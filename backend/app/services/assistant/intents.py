"""Keyword intent detection for the rule-based assistant."""

import re
from dataclasses import dataclass
from enum import StrEnum


class Intent(StrEnum):
    COMPARE = "compare"
    EXPLAIN_LAYER = "explain_layer"
    CLEAR_SKIES = "clear_skies"
    AURORA = "aurora"
    START_TIME = "start_time"
    BEGINNER = "beginner"
    HIKE = "hike"
    PRECIPITATION = "precipitation"
    WEATHER = "weather"
    UNKNOWN = "unknown"


# Order matters: the first match wins, so narrower intents come first.
_PATTERNS = [
    (Intent.COMPARE, r"\bcompar|\bversus\b|\bvs\b"),
    (Intent.EXPLAIN_LAYER, r"\blayer|\blegend\b|\boverlay\b"),
    (Intent.CLEAR_SKIES, r"\bwhere\b.*\b(clear|star)|\bclear skies\b|\bstar ?gaz"),
    (Intent.AURORA, r"\baurora|\bnorthern lights?\b|\bkp\b|\bgeomagnetic"),
    (Intent.START_TIME, r"\b(what time|when)\b.*\b(start|leave|go|hike|head)|\bbest time\b"),
    (Intent.BEGINNER, r"\bbeginner|\bdifficult|\bhow hard\b|\bkids?\b|\beasy\b"),
    (Intent.PRECIPITATION, r"\brain|\bsnow|\bprecipitation|\bwet\b|\bumbrella"),
    (Intent.HIKE, r"\bhik(e|ing)\b|\btrail\b|\bwalk\b|\bsuitable\b|\bsafe\b"),
    (Intent.WEATHER, r"\bweather|\bforecast|\btemperature|\bwind|\bcold\b|\bhot\b|\bcloud"),
]

_COMPARE_NAMES = re.compile(
    r"(?:compare\s+)?(?P<first>.+?)\s+(?:and|with|to|versus|vs\.?)\s+(?P<second>.+?)[?.!]*$", re.I
)
_PRONOUNS = re.compile(r"\b(these|those|both|them|this|here|two|destinations?|places?)\b", re.I)


@dataclass(frozen=True)
class Period:
    """The part of a day a question is about, in local hours."""

    day_offset: int
    start_hour: int
    end_hour: int
    label: str


def classify(message: str) -> Intent:
    text = message.lower()
    return next((i for i, pattern in _PATTERNS if re.search(pattern, text)), Intent.UNKNOWN)


def named_comparison(message: str) -> tuple[str, str] | None:
    """Two place names, or None if the user pointed at a selection ("these two")."""
    match = _COMPARE_NAMES.search(message.strip())
    if not match or _PRONOUNS.search(message):
        return None
    return match["first"].strip(), match["second"].strip()


def period_of(message: str) -> Period:
    text = message.lower()
    offset, day = (1, "tomorrow") if "tomorrow" in text else (0, "today")
    if "morning" in text:
        return Period(offset, 6, 12, "this morning" if offset == 0 else "tomorrow morning")
    if "afternoon" in text:
        return Period(offset, 12, 18, "this afternoon" if offset == 0 else "tomorrow afternoon")
    if "tonight" in text or "evening" in text or "night" in text:
        return Period(offset, 18, 30, "tonight" if offset == 0 else "tomorrow night")
    return Period(offset, 0, 24, day)
