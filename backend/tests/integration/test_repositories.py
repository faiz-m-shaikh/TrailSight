from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from app.algorithms.geo import BoundingBox, line_length_m
from app.database.session import SessionFactory
from app.repositories.environment import EnvironmentRepository
from app.repositories.locations import LocationRepository
from app.repositories.trails import TrailFilters, TrailRepository, TrailSort
from app.schemas.locations import LocationCandidate
from app.schemas.trails import Difficulty, FeatureCandidate, TrailArea, TrailCandidate
from tests.conftest import make_hours

NOW = datetime(2026, 7, 1, tzinfo=UTC)
BOX = BoundingBox(-122, 46, -121, 47)


def trail(refs: list[str], line: list[tuple[float, float]], **extra: object) -> TrailCandidate:
    return TrailCandidate(
        osm_refs=refs, name=str(extra.pop("name", "Ridge")), lines=[line], **extra
    )


async def store(sessions: SessionFactory, *trails: TrailCandidate, features=()) -> None:  # type: ignore[no-untyped-def]
    async with sessions.begin() as session:
        area = TrailArea(trails=list(trails), features=list(features))
        await TrailRepository(session).store_area(BOX, area, NOW)


async def search(sessions: SessionFactory, radius: float = 20_000, **filters: object):  # type: ignore[no-untyped-def]
    async with sessions() as session:
        return await TrailRepository(session).search(
            46.5, -121.5, radius, TrailFilters(**filters),  # type: ignore[arg-type]
            sort=TrailSort.DISTANCE, limit=10, offset=0,
        )  # fmt: skip


async def test_parts_from_neighbouring_downloads_become_one_trail(
    sessions: SessionFactory,
) -> None:
    a, b, c = (-121.5, 46.50), (-121.5, 46.51), (-121.5, 46.52)
    await store(sessions, trail(["way/1", "way/2"], [a, b]))
    [first], _ = await search(sessions)
    await store(sessions, trail(["way/2", "way/3"], [b, c]))
    results, total = await search(sessions)
    assert total == 1
    assert results[0].id == first.id
    assert results[0].length_m == pytest.approx(line_length_m([a, b, c]), rel=0.01)


async def test_search_uses_true_distance_and_filters(sessions: SessionFactory) -> None:
    await store(
        sessions,
        trail(["way/1"], [(-121.5, 46.50), (-121.5, 46.51)], name="Near", difficulty="easy"),
        trail(["way/2"], [(-121.4, 46.50), (-121.4, 46.55)], name="Far 100%"),
    )
    # 0.1 degrees of longitude is 7.7 km at this latitude, not the 11.1 km of the equator.
    assert [t.name for t in (await search(sessions, 7_000))[0]] == ["Near"]
    assert [t.name for t in (await search(sessions, 8_000))[0]] == ["Near", "Far 100%"]
    assert [t.name for t in (await search(sessions, difficulty=Difficulty.EASY))[0]] == ["Near"]
    assert [t.name for t in (await search(sessions, name="100%"))[0]] == ["Far 100%"]
    assert [t.name for t in (await search(sessions, max_length_m=2000))[0]] == ["Near"]


async def test_area_coverage_needs_full_containment_and_freshness(
    sessions: SessionFactory,
) -> None:
    await store(sessions)
    async with sessions() as session:
        repository = TrailRepository(session)
        inside, across = (
            BoundingBox(-121.8, 46.2, -121.2, 46.8),
            BoundingBox(-121.5, 46.5, -120, 47),
        )
        assert await repository.covered_since(inside, NOW - timedelta(days=1)) == NOW
        assert await repository.covered_since(inside, NOW + timedelta(days=1)) is None
        assert await repository.covered_since(across, NOW - timedelta(days=1)) is None


async def test_trailhead_prefers_a_mapped_one(sessions: SessionFactory) -> None:
    head = FeatureCandidate(
        osm_ref="node/1", name="Paradise", kind="trailhead", latitude=46.5005, longitude=-121.5005
    )
    await store(sessions, trail(["way/1"], [(-121.5, 46.5), (-121.5, 46.51)]), features=[head])
    await store(sessions, trail(["way/9"], [(-121.2, 46.2), (-121.2, 46.21)], name="Lonely"))
    async with sessions() as session:
        repository = TrailRepository(session)
        assert (await repository.trailhead(1)).name == "Paradise"
        fallback = await repository.trailhead(2)
        assert (fallback.mapped, fallback.latitude) == (False, 46.2)


async def test_monitored_destinations_within_radius(sessions: SessionFactory, rainier: int) -> None:
    async with sessions() as session:
        repository = LocationRepository(session)
        seattle = (47.6062, -122.3321)
        [(row, metres)] = await repository.monitored_within(*seattle, 120_000, "hiking")
        assert row.id == rainier
        assert metres == pytest.approx(94_600, rel=0.02)
        assert await repository.monitored_within(*seattle, 50_000, "hiking") == []
        assert await repository.monitored_within(*seattle, 120_000, "aurora") == []


async def test_location_upsert_keeps_ids_and_order(sessions: SessionFactory) -> None:
    def candidate(ref: str, name: str) -> LocationCandidate:
        return LocationCandidate(source_ref=ref, name=name, kind="peak", latitude=1, longitude=2)

    async with sessions.begin() as session:
        before = await LocationRepository(session).upsert(
            [candidate("b", "B"), candidate("a", "A")]
        )
    async with sessions.begin() as session:
        after = await LocationRepository(session).upsert(
            [candidate("a", "A2"), candidate("b", "B")]
        )
    assert [r.name for r in before] == ["B", "A"]
    assert [r.name for r in after] == ["A2", "B"]
    assert {r.source_ref: r.id for r in before} == {r.source_ref: r.id for r in after}


async def test_newer_forecast_overwrites_and_old_rows_are_pruned(
    sessions: SessionFactory, rainier: int
) -> None:
    async with sessions.begin() as session:
        repository = EnvironmentRepository(session)
        await repository.store_forecast(rainier, make_hours(3, NOW, temperature_c=1), NOW)
        await repository.store_forecast(rainier, make_hours(3, NOW, temperature_c=9), NOW)
        stored = await repository.forecasts([rainier], NOW, NOW + timedelta(hours=3))
        assert [row.temperature_c for row in stored[rainier]] == [9, 9, 9]
        removed = await repository.prune(NOW + timedelta(days=2, hours=2))
        assert removed["weather_forecasts"] == 2


async def test_radius_search_can_use_the_spatial_index(sessions: SessionFactory) -> None:
    async with sessions() as session:
        await session.execute(text("SET LOCAL enable_seqscan = off"))
        plan = await session.scalars(
            text(
                "EXPLAIN SELECT id FROM trails WHERE ST_DWithin(geom::geography, "
                "ST_SetSRID(ST_MakePoint(-121.5, 46.5), 4326)::geography, 5000)"
            )
        )
        assert "ix_trails_geography" in "\n".join(plan)
