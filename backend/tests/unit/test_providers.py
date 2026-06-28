from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
import respx
from fakeredis import FakeAsyncRedis

from app.algorithms.geo import BoundingBox
from app.core.errors import ProviderError
from app.core.http import ProviderClient
from app.providers.base import ForecastPoint
from app.providers.budget import DailyBudget
from app.providers.elevation import decode_terrarium
from app.providers.geocoding import PHOTON_URL, PhotonProvider
from app.providers.imagery import parse_radar_frames, parse_time_domain, parse_wms_times
from app.providers.open_meteo import FORECAST_URL, OpenMeteoProvider
from app.providers.overpass import OverpassProvider, parse_area
from app.providers.swpc import OVATION_URL, SwpcProvider, parse_kp_series, parse_solar_wind
from app.schemas.trails import Difficulty
from tests.conftest import load_fixture

RAINIER = ForecastPoint(46.85, -121.76)


@pytest.fixture
def open_meteo(http: httpx.AsyncClient, redis: FakeAsyncRedis) -> OpenMeteoProvider:
    return OpenMeteoProvider(http, DailyBudget(redis, limit=10))


@respx.mock
async def test_open_meteo_normalises_a_real_response(open_meteo: OpenMeteoProvider) -> None:
    payload = load_fixture("open_meteo_forecast.json")
    respx.get(FORECAST_URL).respond(json=payload)
    [forecast] = await open_meteo.forecast([RAINIER], days=2)
    assert forecast.timezone == "America/Los_Angeles"
    assert len(forecast.hourly) == 48
    first = forecast.hourly[0]
    assert first.time.tzinfo is not None
    assert first.temperature_c == payload["hourly"]["temperature_2m"][0]
    assert first.wind_gust_kmh == payload["hourly"]["wind_gusts_10m"][0]
    # Daily timestamps are local midnight, which is the previous or same day in UTC.
    local = datetime.fromtimestamp(payload["daily"]["time"][0], UTC) + timedelta(
        seconds=payload["utc_offset_seconds"]
    )
    assert forecast.daily[0].date == local.date()
    assert isinstance(forecast.daily[0].date, date)


@respx.mock
async def test_open_meteo_keeps_missing_values_as_none(open_meteo: OpenMeteoProvider) -> None:
    payload = load_fixture("open_meteo_forecast.json")
    payload["hourly"]["visibility"][0] = None
    del payload["hourly"]["uv_index"]
    respx.get(FORECAST_URL).respond(json=payload)
    [forecast] = await open_meteo.forecast([RAINIER], days=2)
    assert forecast.hourly[0].visibility_m is None
    assert forecast.hourly[0].uv_index is None


@respx.mock
@pytest.mark.parametrize("body", [{"unexpected": True}, [], {"current": {}, "hourly": {}}])
async def test_open_meteo_rejects_malformed_payloads(
    open_meteo: OpenMeteoProvider, body: object
) -> None:
    respx.get(FORECAST_URL).respond(json=body)
    with pytest.raises(ProviderError):
        await open_meteo.forecast([RAINIER], days=2)


@respx.mock
async def test_budget_stops_calls_before_they_are_made(open_meteo: OpenMeteoProvider) -> None:
    route = respx.get(FORECAST_URL)
    with pytest.raises(ProviderError, match="budget"):
        await open_meteo.forecast([RAINIER] * 11, days=2)
    assert not route.called


@respx.mock
async def test_client_retries_then_succeeds(http: httpx.AsyncClient) -> None:
    route = respx.get("https://provider.test/").mock(
        side_effect=[httpx.Response(503), httpx.ReadTimeout("slow"), httpx.Response(200, json=1)]
    )
    client = ProviderClient("Test", http, backoff_seconds=0)
    assert await client.get_json("https://provider.test/") == 1
    assert route.call_count == 3


@respx.mock
async def test_client_reports_timeouts_and_does_not_retry_client_errors(
    http: httpx.AsyncClient,
) -> None:
    client = ProviderClient("Test", http, attempts=2, backoff_seconds=0)
    slow = respx.get("https://provider.test/slow").mock(side_effect=httpx.ReadTimeout("slow"))
    with pytest.raises(ProviderError, match="timed out"):
        await client.get_json("https://provider.test/slow")
    assert slow.call_count == 2
    missing = respx.get("https://provider.test/missing").respond(404)
    with pytest.raises(ProviderError, match="404"):
        await client.get_json("https://provider.test/missing")
    assert missing.call_count == 1


@respx.mock
async def test_client_rejects_invalid_json(http: httpx.AsyncClient) -> None:
    respx.get("https://provider.test/").respond(text="<html>maintenance</html>")
    with pytest.raises(ProviderError, match="JSON"):
        await ProviderClient("Test", http).get_json("https://provider.test/")


@respx.mock
async def test_ovation_grid_is_indexed_by_latitude_and_longitude(http: httpx.AsyncClient) -> None:
    header = load_fixture("swpc_ovation_header.json")
    cells = [[lon, lat, 42 if (lon, lat) == (212, 65) else 0]
             for lon in range(360) for lat in range(-90, 91)]  # fmt: skip
    respx.get(OVATION_URL).respond(json={**header, "coordinates": cells})
    grid = await SwpcProvider(http).ovation()
    assert grid.at(65, -148) == 42
    assert grid.at(65, -147) == 0
    assert grid.valid_at > grid.observed_at


@respx.mock
async def test_partial_ovation_grid_is_rejected(http: httpx.AsyncClient) -> None:
    header = load_fixture("swpc_ovation_header.json")
    respx.get(OVATION_URL).respond(json={**header, "coordinates": [[0, 0, 1]]})
    with pytest.raises(ProviderError):
        await SwpcProvider(http).ovation()


def test_kp_series_accepts_both_published_shapes() -> None:
    rows = load_fixture("swpc_kp_forecast.json")
    parsed = parse_kp_series(rows)
    assert len(parsed) == len(rows)
    assert parsed[-1].status == "predicted"
    assert parsed[0].time.tzinfo is not None
    table = [list(rows[0]), *[list(r.values()) for r in rows]]
    assert parse_kp_series(table) == parsed


def test_solar_wind_merges_two_products() -> None:
    speed = [{"proton_speed": 397, "time_tag": "2026-12-27T20:17:00Z"}]
    field = {"bt": 5, "bz_gsm": -1, "time_tag": "2026-12-27T20:17:00Z"}
    wind = parse_solar_wind(speed, field)
    assert (wind.speed_km_s, wind.bt_nt, wind.bz_nt) == (397, 5, -1)


@respx.mock
async def test_photon_drops_results_that_are_not_destinations(http: httpx.AsyncClient) -> None:
    respx.get(PHOTON_URL).respond(json=load_fixture("photon_search.json"))
    results = await PhotonProvider(http).search("mount rainier", 5)
    assert [(r.name, r.kind) for r in results] == [
        ("Mount Rainier", "mountain"),
        ("Mount Rainier National Park", "park"),
    ]


def test_terrarium_decoding() -> None:
    assert decode_terrarium((128, 0, 0)) == 0
    assert decode_terrarium((145, 40, 128)) == pytest.approx(4392.5)
    assert decode_terrarium((127, 156, 0)) == -100




def way(id: int, points: list[tuple[float, float]], name: str = "Ridge Trail", **tags: str) -> dict:
    geometry = [{"lon": lon, "lat": lat} for lon, lat in points]
    tags = {"highway": "path", "name": name, **tags}
    return {"type": "way", "id": id, "tags": tags, "geometry": geometry}








