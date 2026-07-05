"""Deterministic answers to supported questions, built only from gathered facts."""

from collections.abc import Callable, Sequence
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.algorithms.hiking import assess_hike, best_window
from app.schemas.hiking import HikingAssessment
from app.schemas.weather import ForecastResponse, HourlyConditions
from app.services.assistant.grounding import Grounding
from app.services.assistant.intents import Intent, Period
from app.services.trails import daylight_limits

WET_MM = 0.1
WET_PROBABILITY = 40
DEFAULT_HIKE_HOURS = 4

HELP = (
    "I can answer questions about the place or trail you have selected: whether to hike, when "
    "to start, rain, wind and temperature, aurora chances, clear skies nearby, what a map layer "
    "shows, and how two places compare."
)
NEED_PLACE = "Select a location on the map or search for one first, then ask again."


def answer(facts: Grounding) -> str:
    handler = _HANDLERS.get(facts.intent)
    text = handler(facts) if handler else HELP
    if facts.unavailable:
        text += f"\n\nCould not be loaded: {', '.join(sorted(set(facts.unavailable)))}."
    return text


def _hike(facts: Grounding) -> str:
    assessment, subject = _assessment(facts)
    if assessment is None:
        return _no_window(facts)
    zone = _zone(facts)
    lines = [
        f"**{assessment.rating} ({assessment.score}/100)** for {subject}, "
        f"{_span(assessment.window_start, assessment.window_end, zone)}.",
        assessment.explanation,
    ]
    lines += [f"- {w.severity.capitalize()}: {w.message}" for w in assessment.warnings]
    return "\n".join([*lines, "", assessment.disclaimer])


def _start_time(facts: Grounding) -> str:
    assessment, subject = _assessment(facts)
    if assessment is None:
        return _no_window(facts)
    zone = _zone(facts)
    text = (
        f"The best start for {subject} is around "
        f"**{_clock(assessment.window_start, zone)}**. That window runs until "
        f"{_clock(assessment.window_end, zone)} and scores {assessment.score}/100. "
        f"{assessment.explanation}"
    )
    if assessment.warnings:
        text += " Watch for: " + " ".join(w.message for w in assessment.warnings)
    return text


def _beginner(facts: Grounding) -> str:
    trail = facts.trail
    if trail is None:
        return "Select a trail first. I can then describe its length, climb and mapped difficulty."
    parts = [f"{trail.name} is {trail.length_m / 1000:.1f} km one way as mapped."]
    if trail.elevation_gain_m is not None:
        parts.append(f"It climbs about {trail.elevation_gain_m:.0f} m.")
    if trail.difficulty:
        parts.append(f"OpenStreetMap rates it {trail.difficulty}.")
    else:
        parts.append("OpenStreetMap has no difficulty rating for it.")
    gain = trail.elevation_gain_m or 0
    if trail.difficulty in {"hard", "expert"} or trail.length_m > 12_000 or gain > 700:
        parts.append("That is demanding for a beginner.")
    elif trail.elevation_gain_m is not None and trail.difficulty != "moderate":
        parts.append("On those numbers it is reasonable for a beginner in good weather.")
    else:
        parts.append("That may suit a fit beginner, but check a local trail guide first.")
    parts.append("Current trail surface conditions are not known.")
    return " ".join(parts)


def _precipitation(facts: Grounding) -> str:
    if facts.forecast is None:
        return NEED_PLACE
    period, zone = facts.period, _zone(facts)
    hours = _hours_in(facts.forecast, period)
    if not hours:
        return f"The forecast has no remaining hours for {period.label}."
    place = _place_name(facts)
    wet = [h for h in hours if (h.precipitation_mm or 0) >= WET_MM]
    chance = max((h.precipitation_probability_pct or 0 for h in hours), default=0)
    if not wet:
        likelihood = "is unlikely" if chance < WET_PROBABILITY else "is possible but light"
        return (
            f"Precipitation {likelihood} at {place} {period.label}. "
            f"The highest hourly chance is {chance:.0f}%."
        )
    total = sum(h.precipitation_mm or 0 for h in hours)
    snow = sum(h.snowfall_cm or 0 for h in hours)
    kind = f"snow (about {snow:.1f} cm)" if snow >= 0.5 else "rain"
    return (
        f"Yes, {kind} is forecast at {place} {period.label}. About {total:.1f} mm of "
        f"precipitation falls in {len(wet)} of {len(hours)} hours, starting around "
        f"{_clock(wet[0].time, zone)}. The highest hourly chance is {chance:.0f}%."
    )


def _weather(facts: Grounding) -> str:
    if facts.forecast is None:
        return NEED_PLACE
    hours = _hours_in(facts.forecast, facts.period)
    if not hours:
        return f"The forecast has no remaining hours for {facts.period.label}."
    return f"{_place_name(facts)} {facts.period.label}: {_describe(hours)}"


def _aurora(facts: Grounding) -> str:
    if facts.aurora is None:
        return NEED_PLACE if facts.place is None else "The aurora outlook is not available."
    outlook = facts.aurora
    assessment, zone = outlook.assessment, ZoneInfo(outlook.timezone)
    lines = [
        f"Viewing potential at {_place_name(facts)} tonight is "
        f"**{assessment.level.lower()} ({assessment.index}/100)**."
    ]
    if assessment.best_time:
        lines[0] += f" The best hour is around {_clock(assessment.best_time, zone)}."
    lines += [f"- {note}" for note in assessment.explanation]
    if outlook.kp_needed > 9:
        lines.append("- This latitude is too far from the auroral oval even in major storms.")
    else:
        current = outlook.space_weather.kp_current
        now = f" The latest measured Kp is {current.kp:.1f}." if current else ""
        lines.append(
            f"- Aurora low on the horizon here needs roughly Kp {outlook.kp_needed:.0f}.{now}"
        )
    return "\n".join([*lines, "", assessment.disclaimer])


def _clear_skies(facts: Grounding) -> str:
    ranking = facts.clear_skies
    if ranking is None:
        return NEED_PLACE if facts.place is None else "The clear sky ranking is not available."
    if not ranking.results:
        return ranking.note or "No monitored stargazing destination nearby has forecast data."
    lines = [f"Clearest of {ranking.evaluated} monitored stargazing destinations nearby tonight:"]
    lines += [
        f"{i}. **{r.location.name}**, {r.distance_km:.0f} km away in a straight line. "
        f"{' '.join(r.reasons)}"
        for i, r in enumerate(ranking.results, 1)
    ]
    return "\n".join(lines)


def _explain_layer(facts: Grounding) -> str:
    if not facts.active_layers:
        return "No environmental layer is switched on. Turn one on in the layer panel first."
    return "\n".join(
        f"**{d.name}** ({d.kind}, from {d.provider}): {d.description} Coverage: {d.coverage}"
        for d in facts.active_layers
    )


def _compare(facts: Grounding) -> str:
    if len(facts.comparison) < 2:
        return (
            "Name two places, for example “compare Zion and Bryce Canyon”, or save two "
            "places and ask me to compare them."
        )
    lines, scores = [], []
    for place, forecast in facts.comparison:
        hours = _hours_in(forecast, _daytime(facts.period))
        if not hours:
            return f"The forecast has no remaining daytime hours for {facts.period.label}."
        score = assess_hike(hours).score
        scores.append((score, place.name))
        lines.append(f"- **{place.name}**: {_describe(hours)} Hiking score {score}/100.")
    scores.sort(reverse=True)
    gap = scores[0][0] - scores[1][0]
    verdict = (
        "Conditions are about equal."
        if gap < 5
        else f"{scores[0][1]} has the better hiking weather."
    )
    heading = f"Daytime conditions {facts.period.label}:"
    return "\n".join([heading, *lines, "", verdict])


_HANDLERS: dict[Intent, Callable[[Grounding], str]] = {
    Intent.HIKE: _hike,
    Intent.START_TIME: _start_time,
    Intent.BEGINNER: _beginner,
    Intent.PRECIPITATION: _precipitation,
    Intent.WEATHER: _weather,
    Intent.AURORA: _aurora,
    Intent.CLEAR_SKIES: _clear_skies,
    Intent.EXPLAIN_LAYER: _explain_layer,
    Intent.COMPARE: _compare,
}


def _assessment(facts: Grounding) -> tuple[HikingAssessment | None, str]:
    if facts.trail_weather and facts.trail:
        return facts.trail_weather.assessment, facts.trail.name
    subject = _place_name(facts)
    if facts.forecast is None:
        return None, subject
    start, end = _bounds(facts.forecast, facts.period)
    day = datetime.now(_zone(facts)).date() + timedelta(days=facts.period.day_offset)
    first_light, last_light = daylight_limits(facts.forecast, day)
    start, end = max(start, first_light), min(end, last_light)
    return best_window(facts.forecast.hourly, DEFAULT_HIKE_HOURS, start, end), subject


def _no_window(facts: Grounding) -> str:
    if facts.forecast is None and facts.trail_weather is None:
        return NEED_PLACE
    return (
        f"There is not enough daylight left {facts.period.label} for a hike of this length. "
        "Try asking about tomorrow."
    )


def _daytime(period: Period) -> Period:
    if (period.start_hour, period.end_hour) == (0, 24):
        return Period(period.day_offset, 7, 19, period.label)
    return period


def _bounds(forecast: ForecastResponse, period: Period) -> tuple[datetime, datetime]:
    zone = ZoneInfo(forecast.timezone)
    now = datetime.now(zone)
    day = now.date() + timedelta(days=period.day_offset)
    midnight = datetime.combine(day, time(), zone)
    start = midnight + timedelta(hours=period.start_hour)
    this_hour = now.replace(minute=0, second=0, microsecond=0)
    return max(start, this_hour), midnight + timedelta(hours=period.end_hour)


def _hours_in(forecast: ForecastResponse, period: Period) -> list[HourlyConditions]:
    start, end = _bounds(forecast, period)
    return [h for h in forecast.hourly if start <= h.time < end]


def _describe(hours: Sequence[HourlyConditions]) -> str:
    parts = []
    temperatures = [h.temperature_c for h in hours if h.temperature_c is not None]
    if temperatures:
        parts.append(f"{min(temperatures):.0f} to {max(temperatures):.0f}°C")
    clouds = [h.cloud_cover_pct for h in hours if h.cloud_cover_pct is not None]
    if clouds:
        parts.append(f"{sum(clouds) / len(clouds):.0f}% cloud on average")
    gusts = [h.wind_gust_kmh for h in hours if h.wind_gust_kmh is not None]
    if gusts:
        parts.append(f"gusts up to {max(gusts):.0f} km/h")
    amounts = [h.precipitation_mm for h in hours if h.precipitation_mm is not None]
    if amounts:
        parts.append(f"{sum(amounts):.1f} mm of precipitation")
    return ", ".join(parts) + "." if parts else "no forecast values are available."


def _place_name(facts: Grounding) -> str:
    return facts.place.name if facts.place else "the selected location"


def _zone(facts: Grounding) -> ZoneInfo:
    if facts.trail_weather:
        return ZoneInfo(facts.trail_weather.timezone)
    return ZoneInfo(facts.forecast.timezone if facts.forecast else "UTC")


def _clock(moment: datetime, zone: ZoneInfo) -> str:
    local = moment.astimezone(zone)
    return f"{local:%a} {local:%H:%M}"


def _span(start: datetime, end: datetime, zone: ZoneInfo) -> str:
    return f"{_clock(start, zone)} to {end.astimezone(zone):%H:%M} local time"
