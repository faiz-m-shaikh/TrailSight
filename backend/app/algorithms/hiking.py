"""Hiking suitability from forecast weather.

Input: hourly conditions covering a hike. Output: a 0-100 score, the factors behind it, and
hazard warnings.

Each factor maps to 0-100 through a piecewise-linear curve, then blends its mean over the
window with its worst hour, because one bad hour on a ridge matters more than an average
suggests. Factors the provider did not supply are excluded and their weight is shared among
the rest. Hazards cap the final score, so good conditions elsewhere cannot hide them.

The curves encode general hiking guidance, not a validated safety model.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from statistics import fmean

from pydantic import BaseModel, Field, model_validator

from app.algorithms.scoring import interpolate
from app.schemas.hiking import FactorScore, HikingAssessment, HikingWarning, Severity
from app.schemas.weather import HourlyConditions

SEVERE_SCORE_CAP = 25
CAUTION_SCORE_CAP = 60
WORST_HOUR_SHARE = 0.5

THUNDERSTORM_CODES = frozenset({95, 96, 99})
FREEZING_RAIN_CODES = frozenset({56, 57, 66, 67})

TEMPERATURE_CURVE = [(-20, 0), (-5, 35), (5, 75), (10, 100), (21, 100), (28, 65), (35, 15), (40, 0)]
WIND_CURVE = [(10, 100), (25, 75), (40, 40), (60, 5), (75, 0)]
RAIN_CURVE = [(0.0, 100), (0.3, 75), (1.0, 50), (3.0, 20), (7.0, 0)]
VISIBILITY_CURVE = [(200, 0), (1000, 20), (5000, 70), (10000, 95), (16000, 100)]
CLOUD_CURVE = [(20, 100), (60, 85), (100, 60)]

# Gusts are brief, so they count for less than sustained wind of the same speed.
GUST_EQUIVALENCE = 0.65


class HikingWeights(BaseModel):
    """Relative importance of each factor. Only the ratios matter."""

    temperature: float = Field(default=0.28, ge=0)
    wind: float = Field(default=0.22, ge=0)
    precipitation: float = Field(default=0.30, ge=0)
    visibility: float = Field(default=0.12, ge=0)
    cloud_cover: float = Field(default=0.08, ge=0)

    @model_validator(mode="after")
    def at_least_one_positive(self) -> "HikingWeights":
        if not any(self.model_dump().values()):
            raise ValueError("at least one hiking weight must be positive")
        return self


@dataclass(frozen=True)
class _Factor:
    key: str
    label: str
    read: Callable[[HourlyConditions], float | None]
    curve: Sequence[tuple[float, float]]
    describe: Callable[[Sequence[float]], str]


def _felt_temperature(hour: HourlyConditions) -> float | None:
    felt = hour.apparent_temperature_c
    return felt if felt is not None else hour.temperature_c


def _effective_wind(hour: HourlyConditions) -> float | None:
    if hour.wind_speed_kmh is None:
        return None
    return max(hour.wind_speed_kmh, (hour.wind_gust_kmh or 0) * GUST_EQUIVALENCE)


def _expected_precipitation(hour: HourlyConditions) -> float | None:
    """Precipitation amount, raised when rain is likely but the modelled amount is small."""
    if hour.precipitation_mm is None:
        return None
    probability = (hour.precipitation_probability_pct or 0) / 100
    return max(hour.precipitation_mm, 0.5 * probability)


def _range(values: Sequence[float], unit: str, digits: int = 0) -> str:
    low, high = f"{min(values):.{digits}f}", f"{max(values):.{digits}f}"
    return f"{low}{unit}" if low == high else f"{low} to {high}{unit}"


_FACTORS = [
    _Factor("temperature", "Temperature", _felt_temperature, TEMPERATURE_CURVE,
            lambda v: f"Feels like {_range(v, '°C')}"),
    _Factor("wind", "Wind", _effective_wind, WIND_CURVE,
            lambda v: f"Effective wind {_range(v, ' km/h')}"),
    _Factor("precipitation", "Precipitation", _expected_precipitation, RAIN_CURVE,
            lambda v: f"Expected intensity {_range(v, ' mm/h', 1)}"),
    _Factor("visibility", "Visibility", lambda h: h.visibility_m, VISIBILITY_CURVE,
            lambda v: f"Visibility {_range([x / 1000 for x in v], ' km', 1)}"),
    _Factor("cloud_cover", "Cloud cover", lambda h: h.cloud_cover_pct, CLOUD_CURVE,
            lambda v: f"Cloud cover {_range(v, '%')}"),
]  # fmt: skip


@dataclass(frozen=True)
class _Hazard:
    code: str
    severity: Severity
    message: str
    applies: Callable[[HourlyConditions], bool]


def _above(value: float | None, limit: float) -> bool:
    return value is not None and value >= limit


def _below(value: float | None, limit: float) -> bool:
    return value is not None and value <= limit


_HAZARDS = [
    _Hazard("thunderstorm", Severity.SEVERE, "Thunderstorms are forecast.",
            lambda h: h.weather_code in THUNDERSTORM_CODES),
    _Hazard("freezing_rain", Severity.SEVERE, "Freezing rain is forecast.",
            lambda h: h.weather_code in FREEZING_RAIN_CODES),
    _Hazard("damaging_gusts", Severity.SEVERE, "Gusts of 75 km/h or more are forecast.",
            lambda h: _above(h.wind_gust_kmh, 75)),
    _Hazard("extreme_cold", Severity.SEVERE, "It will feel like -20°C or colder.",
            lambda h: _below(_felt_temperature(h), -20)),
    _Hazard("extreme_heat", Severity.SEVERE, "It will feel like 38°C or hotter.",
            lambda h: _above(_felt_temperature(h), 38)),
    _Hazard("heavy_precipitation", Severity.SEVERE, "Precipitation of 7 mm/h or more is forecast.",
            lambda h: _above(h.precipitation_mm, 7)),
    _Hazard("strong_gusts", Severity.CAUTION, "Gusts above 50 km/h are forecast.",
            lambda h: _above(h.wind_gust_kmh, 50) and not _above(h.wind_gust_kmh, 75)),
    _Hazard("low_visibility", Severity.CAUTION, "Visibility may drop below 1 km.",
            lambda h: _below(h.visibility_m, 1000)),
    _Hazard("snowfall", Severity.CAUTION, "Snowfall of 1 cm/h or more is forecast.",
            lambda h: _above(h.snowfall_cm, 1)),
    _Hazard("very_cold", Severity.CAUTION, "It will feel like -10°C or colder.",
            lambda h: _below(_felt_temperature(h), -10) and not _below(_felt_temperature(h), -20)),
    _Hazard("very_high_uv", Severity.CAUTION, "UV index reaches 8 or more.",
            lambda h: _above(h.uv_index, 8)),
]  # fmt: skip

# Reported so people can prepare, but not a reason to mark the hike down.
_ADVISORY_ONLY = frozenset({"very_high_uv"})


def find_hazards(hours: Sequence[HourlyConditions]) -> list[HikingWarning]:
    """Each hazard once, at the first hour it appears."""
    warnings = []
    for hazard in _HAZARDS:
        first = next((h for h in hours if hazard.applies(h)), None)
        if first:
            warnings.append(
                HikingWarning(
                    code=hazard.code,
                    severity=hazard.severity,
                    message=hazard.message,
                    time=first.time,
                )
            )
    return warnings


def assess_hike(
    hours: Sequence[HourlyConditions], weights: HikingWeights | None = None
) -> HikingAssessment:
    if not hours:
        raise ValueError("at least one hour of conditions is required")
    weight_by_key = (weights or HikingWeights()).model_dump()

    scored: list[tuple[_Factor, float, str]] = []
    unavailable: list[str] = []
    for factor in _FACTORS:
        values = [v for h in hours if (v := factor.read(h)) is not None]
        if not values:
            unavailable.append(factor.label)
            continue
        scores = [interpolate(v, factor.curve) for v in values]
        blended = (1 - WORST_HOUR_SHARE) * fmean(scores) + WORST_HOUR_SHARE * min(scores)
        scored.append((factor, blended, factor.describe(values)))

    total_weight = sum(weight_by_key[f.key] for f, _, _ in scored)
    if total_weight == 0:
        raise ValueError("no weighted factor has data for this period")
    factors = [
        FactorScore(
            name=f.label,
            score=round(score, 1),
            weight=round(weight_by_key[f.key] / total_weight, 3),
            summary=summary,
        )
        for f, score, summary in scored
    ]
    raw = sum(score * weight_by_key[f.key] for f, score, _ in scored) / total_weight
    warnings = find_hazards(hours)
    score = round(min(raw, _score_cap(warnings)))
    return HikingAssessment(
        score=score,
        rating=rate(score),
        window_start=hours[0].time,
        window_end=hours[-1].time + timedelta(hours=1),
        factors=factors,
        warnings=warnings,
        unavailable_factors=unavailable,
        explanation=_explain(factors, warnings, score),
    )


def best_window(
    hours: Sequence[HourlyConditions],
    duration_hours: int,
    earliest: datetime,
    latest_finish: datetime,
    weights: HikingWeights | None = None,
) -> HikingAssessment | None:
    """Highest-scoring window of `duration_hours` inside the limits, or None if none fits."""
    usable = [
        h for h in hours if h.time >= earliest and h.time + timedelta(hours=1) <= latest_finish
    ]
    windows = [usable[i : i + duration_hours] for i in range(len(usable) - duration_hours + 1)]
    assessments = [assess_hike(window, weights) for window in windows]
    return max(assessments, key=lambda a: a.score, default=None)


def estimate_duration_hours(length_m: float, gain_m: float | None) -> float:
    """Naismith's rule: 5 km/h on the flat plus an hour for every 600 m climbed."""
    return length_m / 5000 + (gain_m or 0) / 600


def rate(score: float) -> str:
    if score >= 80:
        return "Excellent"
    if score >= 65:
        return "Good"
    if score >= 45:
        return "Fair"
    if score > SEVERE_SCORE_CAP:
        return "Poor"
    return "Not recommended"


def _score_cap(warnings: Sequence[HikingWarning]) -> int:
    limiting = [w for w in warnings if w.code not in _ADVISORY_ONLY]
    if any(w.severity is Severity.SEVERE for w in limiting):
        return SEVERE_SCORE_CAP
    return CAUTION_SCORE_CAP if limiting else 100


def _explain(factors: Sequence[FactorScore], warnings: Sequence[HikingWarning], score: int) -> str:
    severe = [w.message for w in warnings if w.severity is Severity.SEVERE]
    if severe:
        return " ".join(severe) + " This outweighs any other favourable conditions."
    ranked = sorted(factors, key=lambda f: f.score)
    weakest, strongest = ranked[0], ranked[-1]
    if weakest.score >= 80:
        return "All assessed weather factors are favourable."
    parts = [f"The main limit is {weakest.name.lower()} ({_lower_first(weakest.summary)})."]
    if strongest.score >= 80 and score >= 45:
        name, detail = strongest.name.lower(), _lower_first(strongest.summary)
        parts.append(f"The strongest factor is {name} ({detail}).")
    return " ".join(parts)


def _lower_first(text: str) -> str:
    return text[0].lower() + text[1:]
