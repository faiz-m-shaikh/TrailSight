from datetime import UTC, datetime
from typing import Any

import httpx

from trailsight_pipeline import hazards

NOW = datetime(2026, 12, 29, 12, tzinfo=UTC)
ALIASES = hazards.read_aliases("CODE,ALIAS_CODE,ALIAS_TYPE\nFR001,FR612,NUTS3\n")


def alert(**changes: Any) -> dict[str, Any]:
    info = {
        "language": "en-GB",
        "event": "Wind",
        "headline": "Orange wind warning",
        "description": "Gusts  of\n120 km/h.",
        "senderName": "GeoSphere Austria",
        "onset": "2026-12-29T18:00:00+01:00",
        "expires": "2026-12-30T06:00:00+01:00",
        "parameter": [{"valueName": "awareness_level", "value": "3; orange; Severe"}],
        "area": [{"geocode": [{"valueName": "EMMA_ID", "value": "AT407"}]}],
        **changes,
    }
    return {"info": [{**info, "language": "de-DE", "headline": "Windwarnung"}, info]}


def test_a_warning_is_read_in_english() -> None:
    warning = hazards.to_warning(alert(), ALIASES, NOW)
    assert warning is not None
    assert warning["event"] == "Orange wind warning"
    assert warning["level"] == 3
    assert warning["text"] == "Gusts of 120 km/h."
    assert warning["codes"] == ["AT407"]


def test_only_what_still_matters_is_kept() -> None:
    green = [{"valueName": "awareness_level", "value": "1; green; Minor"}]
    assert hazards.to_warning(alert(parameter=green), ALIASES, NOW) is None
    assert hazards.to_warning(alert(expires="2026-12-29T10:00:00+01:00"), ALIASES, NOW) is None
    assert hazards.to_warning(alert(onset="2027-01-20T10:00:00+01:00"), ALIASES, NOW) is None
    assert hazards.to_warning(alert(area=[]), ALIASES, NOW) is None


def test_other_codes_and_outlines_are_understood() -> None:
    french = hazards.to_warning(
        alert(area=[{"geocode": [{"valueName": "NUTS3", "value": "FR612"}]}]), ALIASES, NOW
    )
    assert french is not None and french["codes"] == ["FR001"]
    square = "61.0,8.0 61.0,9.0 62.0,9.0 62.001,9.001 62.0,8.0 61.0,8.0"
    norwegian = hazards.to_warning(alert(area=[{"polygon": [square]}]), ALIASES, NOW)
    assert norwegian is not None
    assert norwegian["rings"] == [[[8.0, 61.0], [9.0, 61.0], [9.0, 62.0], [8.0, 62.0], [8.0, 61.0]]]


def test_the_same_warning_for_two_districts_becomes_one() -> None:
    other = alert(area=[{"geocode": [{"valueName": "EMMA_ID", "value": "AT408"}]}])
    found = [hazards.to_warning(row, ALIASES, NOW) for row in (alert(), other)]
    merged = hazards.merge(w for w in found if w)
    assert [w["codes"] for w in merged] == [["AT407", "AT408"]]


def test_a_country_that_does_not_answer_is_reported_as_missing() -> None:
    def answer(request: httpx.Request) -> httpx.Response:
        if request.url == hazards.ALIASES_URL:
            return httpx.Response(200, text="CODE,ALIAS_CODE,ALIAS_TYPE\n")
        if request.url.path.endswith("feeds-norway"):
            return httpx.Response(503)
        found = [{"alert": alert()}] if request.url.path.endswith("feeds-austria") else []
        return httpx.Response(200, json={"warnings": found})

    with httpx.Client(transport=httpx.MockTransport(answer)) as client:
        copy = hazards.fetch_warnings(client, NOW)
    assert copy["missing"] == ["NO"]
    assert len(copy["warnings"]) == 1


def test_fires_are_joined_into_spots_without_the_doubtful_ones() -> None:
    rows = "latitude,longitude,confidence,frp\n10.001,20.001,nominal,3.2\n10.004,20.003,high,9.6\n50,8,low,99\n"  # noqa: E501
    assert hazards.to_fires(rows) == [[20.0, 10.0, 10]]
