import json
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
import respx
from redis.asyncio import Redis

from app.core.config import Settings
from app.database.session import SessionFactory
from app.main import create_app
from app.providers.geocoding import OPEN_METEO_URL as GEONAMES_URL
from app.providers.geocoding import PHOTON_URL
from app.providers.open_meteo import FORECAST_URL
from app.providers.swpc import OVATION_URL
from app.repositories.environment import EnvironmentRepository
from app.schemas.aurora import KpReading, KpStatus, OvationGrid, SolarWind
from tests.conftest import load_fixture, make_hours


@pytest.fixture
async def client(
    settings: Settings, sessions: SessionFactory, real_redis: Redis
) -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(settings)
    transport = httpx.ASGITransport(app=app)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=transport, base_url="http://api") as client,
    ):
        yield client


@pytest.fixture
def upstream() -> Iterator[respx.MockRouter]:
    """Every outgoing request must be mocked. An unexpected one fails the test."""
    with respx.mock(assert_all_called=False) as router:
        yield router


async def test_health(client: httpx.AsyncClient) -> None:
    response = await client.get("/api/health")
    assert response.json() == {"status": "ok", "database": True, "cache": True}


async def test_forecast_is_cached_and_labelled(
    client: httpx.AsyncClient, upstream: respx.MockRouter
) -> None:
    route = upstream.get(FORECAST_URL).respond(json=load_fixture("open_meteo_forecast.json"))
    query = {"lat": 46.85, "lon": -121.76}
    forecast = (await client.get("/api/weather/forecast", params=query)).json()
    current = (await client.get("/api/weather/current", params=query)).json()
    assert route.call_count == 1
    assert forecast["source"]["kind"] == "forecast"
    # Open-Meteo's current values come from a model, so they are not called observations.
    assert current["source"]["kind"] == "analysis"


async def test_invalid_input_has_a_consistent_error_shape(client: httpx.AsyncClient) -> None:
    response = await client.get("/api/weather/forecast", params={"lat": 91, "lon": 0})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "invalid_request"
    assert error["issues"][0]["field"] == "query.lat"
    missing = await client.get("/api/trails/12345")
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")


async def test_provider_failure_is_a_503_without_internal_details(
    client: httpx.AsyncClient, upstream: respx.MockRouter
) -> None:
    upstream.get(FORECAST_URL).respond(400, text="secret upstream detail")
    response = await client.get("/api/weather/forecast", params={"lat": 1, "lon": 1})
    assert response.status_code == 503
    assert response.json()["error"]["provider"] == "Open-Meteo"
    assert "secret" not in response.text


async def test_search_falls_back_to_the_second_geocoder(
    client: httpx.AsyncClient, upstream: respx.MockRouter
) -> None:
    upstream.get(PHOTON_URL).respond(403)
    place = {"id": 1, "name": "Zion", "feature_code": "PRK", "latitude": 37.3, "longitude": -113}
    upstream.get(GEONAMES_URL).respond(json={"results": [place]})
    body = (await client.get("/api/locations/search", params={"q": "Zion"})).json()
    assert body["source"]["provider"] == "Open-Meteo Geocoding"
    location = body["results"][0]
    stored = await client.get(f"/api/locations/{location['id']}")
    assert stored.json() == location


async def store_night(sessions: SessionFactory, location_id: int, **conditions: object) -> None:
    now = datetime.now(UTC)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1)
    async with sessions.begin() as session:
        repository = EnvironmentRepository(session)
        await repository.store_forecast(location_id, make_hours(96, start, **conditions), now)


async def test_recommendations_use_stored_forecasts_only(
    client: httpx.AsyncClient, upstream: respx.MockRouter, sessions: SessionFactory, rainier: int
) -> None:
    await store_night(sessions, rainier, cloud_cover_pct=0)
    query = {"latitude": 47.6, "longitude": -122.3, "radius_km": 200}
    hiking = (await client.get("/api/recommendations", params=query)).json()
    assert [r["location"]["name"] for r in hiking["results"]] == ["Mount Rainier"]
    assert hiking["results"][0]["score"] >= 90
    assert hiking["results"][0]["distance_km"] == pytest.approx(94, abs=3)
    stars = (
        await client.get("/api/recommendations", params={**query, "activity": "stargazing"})
    ).json()
    assert "0%" in stars["results"][0]["reasons"][0]
    assert not upstream.calls

    nowhere = await client.get("/api/recommendations", params={**query, "radius_km": 10})
    assert nowhere.json()["results"] == []
    assert "larger radius" in nowhere.json()["note"]


async def test_space_weather_comes_from_the_pipeline_when_fresh(
    client: httpx.AsyncClient, upstream: respx.MockRouter, sessions: SessionFactory
) -> None:
    now = datetime.now(UTC)
    async with sessions.begin() as session:
        repository = EnvironmentRepository(session)
        reading = KpReading(time=now - timedelta(hours=1), kp=4.33, status=KpStatus.OBSERVED)
        await repository.store_space_weather([reading], SolarWind(observed_at=now, bz_nt=-5), now)
        values = [[0] * 360 for _ in range(181)]
        await repository.store_ovation(
            OvationGrid(observed_at=now, valid_at=now, values=values), now
        )
    body = (await client.get("/api/aurora/current")).json()
    assert body["kp_current"]["kp"] == 4.33
    assert (await client.get("/api/aurora/forecast")).status_code == 200
    assert not upstream.calls


async def test_aurora_falls_back_to_noaa_when_the_pipeline_is_idle(
    client: httpx.AsyncClient, upstream: respx.MockRouter
) -> None:
    cells = [[lon, lat, 1] for lon in range(360) for lat in range(-90, 91)]
    header = load_fixture("swpc_ovation_header.json")
    route = upstream.get(OVATION_URL).respond(json={**header, "coordinates": cells})
    assert (await client.get("/api/aurora/forecast")).status_code == 200
    assert route.called


async def test_layers_fail_independently(
    client: httpx.AsyncClient, upstream: respx.MockRouter
) -> None:
    upstream.get("https://api.rainviewer.com/public/weather-maps.json").respond(
        json=load_fixture("rainviewer_index.json")
    )
    upstream.route().respond(404)
    layers = {
        layer["id"]: layer
        for layer in (await client.get("/api/environmental/layers")).json()["layers"]
    }
    assert layers["radar"]["available"] and layers["radar"]["frames"]
    assert layers["temperature"]["available"]
    assert not layers["lightning"]["available"]
    assert "nowCOAST" in layers["lightning"]["unavailable_reason"]


async def test_assistant_streams_a_grounded_answer(
    client: httpx.AsyncClient, upstream: respx.MockRouter
) -> None:
    upstream.get(FORECAST_URL).respond(json=load_fixture("open_meteo_forecast.json"))
    body = {
        "message": "What does this layer show?",
        "context": {
            "place": {"name": "Rainier", "latitude": 46.85, "longitude": -121.76},
            "active_layers": ["radar"],
        },
    }
    response = await client.post("/api/assistant/chat", json=body)
    assert response.headers["content-type"].startswith("text/event-stream")
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line]
    assert [e["type"] for e in events] == ["meta", "delta", "done"]
    assert events[0]["engine"] == "rules"
    assert "Rain radar" in events[1]["text"]


async def test_rate_limit(settings: Settings, sessions: SessionFactory, real_redis: Redis) -> None:
    app = create_app(settings.model_copy(update={"rate_limit_per_minute": 2}))
    transport = httpx.ASGITransport(app=app)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=transport, base_url="http://api") as client,
    ):
        statuses = [(await client.get("/api/environmental/status")).status_code for _ in range(4)]
        assert statuses.count(200) >= 2 and statuses[-1] == 429
        assert (await client.get("/api/health")).status_code == 200
