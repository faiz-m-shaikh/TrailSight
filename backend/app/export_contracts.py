"""Write shared test cases for the scoring models: python -m app.export_contracts

The site runs these models in the browser, so each exists in Python and in TypeScript. Both test
suites check themselves against these files, which stops the two from drifting apart.
"""

import json
import random
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.algorithms.aurora import SkyHour, assess_aurora
from app.algorithms.hiking import assess_hike
from app.schemas.aurora import KpReading, KpStatus
from app.schemas.weather import HourlyConditions

CONTRACTS = Path(__file__).parents[2] / "contracts"
CASES = 60
START = datetime(2026, 7, 1, 8, tzinfo=UTC)


def hiking_cases(source: random.Random) -> list[dict[str, object]]:
    def maybe(low: float, high: float, digits: int = 1) -> float | None:
        return None if source.random() < 0.06 else round(source.uniform(low, high), digits)

    cases = []
    for _ in range(CASES):
        warmth = source.uniform(-22, 38)
        hours = [
            HourlyConditions(
                time=START + timedelta(hours=i),
                temperature_c=round(warmth + i, 1),
                apparent_temperature_c=maybe(warmth - 4, warmth + 3),
                precipitation_mm=source.choice([0, 0, 0, maybe(0, 9)]),
                precipitation_probability_pct=maybe(0, 100, 0),
                snowfall_cm=source.choice([0, 0, maybe(0, 3)]),
                weather_code=source.choice([0, 2, 3, 61, 71, 66, 95]),
                cloud_cover_pct=maybe(0, 100, 0),
                wind_speed_kmh=maybe(0, 55),
                wind_gust_kmh=maybe(10, 90),
                visibility_m=maybe(300, 40_000, 0),
                uv_index=maybe(0, 11),
            )
            for i in range(source.randint(1, 6))
        ]
        result = assess_hike(hours)
        cases.append(
            {
                "hours": [h.model_dump(mode="json", exclude_unset=True) for h in hours],
                "score": result.score,
                "warnings": [w.code for w in result.warnings],
            }
        )
    return cases


def aurora_cases(source: random.Random) -> list[dict[str, object]]:
    cases: list[dict[str, object]] = []
    for _ in range(CASES):
        latitude, longitude = round(source.uniform(-75, 80), 2), round(source.uniform(-180, 180), 2)
        kp = round(source.uniform(0, 9), 2)
        sky = SkyHour(
            time=START,
            solar_elevation_deg=round(source.uniform(-50, 0), 1),
            moon_elevation_deg=round(source.uniform(-60, 60), 1),
            moon_illumination=round(source.random(), 2),
            cloud_cover_pct=source.choice([None, round(source.uniform(0, 100), 0)]),
        )
        series = [KpReading(time=START, kp=kp, status=KpStatus.PREDICTED)]
        result = assess_aurora(latitude, longitude, [sky], series, None)
        cases.append(
            {
                "latitude": latitude,
                "longitude": longitude,
                "kp": kp,
                "sun": sky.solar_elevation_deg,
                "moon": sky.moon_elevation_deg,
                "moonLit": sky.moon_illumination,
                "cloud": sky.cloud_cover_pct,
                "index": result.index,
            }
        )
    return cases


def main() -> None:
    CONTRACTS.mkdir(exist_ok=True)
    for name, cases in {
        "hiking": hiking_cases(random.Random(1)),
        "aurora": aurora_cases(random.Random(2)),
    }.items():
        (CONTRACTS / f"{name}.json").write_text(json.dumps(cases, indent=1) + "\n")


if __name__ == "__main__":
    main()
