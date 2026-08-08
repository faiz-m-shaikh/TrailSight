import json
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from trailsight_pipeline import parks

FIXTURES = Path(__file__).parent / "fixtures" / "nps"
KINDS = (
    "parks",
    "alerts",
    "thingstodo",
    "campgrounds",
    "visitorcenters",
    "parkinglots",
    "feespasses",
)


def zion() -> dict[str, parks.Record]:
    raw = {kind: json.loads((FIXTURES / f"{kind}.json").read_text())["data"] for kind in KINDS}
    return parks.assemble(raw, datetime(2026, 12, 29, tzinfo=UTC))


def test_a_park_gathers_everything_that_belongs_to_it() -> None:
    park = zion()["zion"]
    assert park["name"] == "Zion National Park"
    assert park["fees"][0]["cost"] == "35.00"
    assert park["alerts"][0]["category"] == "Park Closure"
    assert park["hikes"][0]["name"] == "La Verkin Creek Trail to Kolob Arch"
    assert park["hikes"][0]["pets"] == "no"
    assert park["campgrounds"][0]["reserve"].startswith("https://www.recreation.gov/")


def test_a_park_lists_its_parking_and_entry_rules() -> None:
    park = zion()["zion"]
    assert park["lots"][0]["name"] == "Zion Canyon Scenic Drive Parking"
    assert park["lots"][0]["position"] == [-112.97402, 37.21776]
    assert park["rules"]["takesNationalPass"] is True
    assert park["rules"]["timedEntryTitle"].startswith("Timed entry reservations")


def test_texts_are_free_of_markup() -> None:
    assert (
        parks.plain("<p>Bring <b>water</b>.</p><p>Go&nbsp;early.</p>") == "Bring water. Go early."
    )
    assert "<" not in json.dumps(zion())


def test_long_texts_end_with_a_sentence() -> None:
    assert (
        parks.plain("One sentence here. " * 40, 60)
        == "One sentence here. " * 2 + "One sentence here."
    )


@pytest.mark.parametrize(
    ("url", "kept"),
    [
        ("http://www.nps.gov/zion/index.htm", "https://www.nps.gov/zion/index.htm"),
        ("javascript:alert(1)", None),
        ("https://nps.gov.example.com/a", None),
        ("", None),
    ],
)
def test_only_official_links_are_kept(url: str, kept: str | None) -> None:
    assert parks.official(url) == kept


def service(remaining: str, seen: list[httpx.Request]) -> parks.ParkService:
    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        start = int(request.url.params["start"])
        data = [{"id": start + i} for i in range(2)] if start < 4 else []
        headers = {"x-ratelimit-remaining": remaining}
        return httpx.Response(200, json={"total": "4", "data": data}, headers=headers)

    client = httpx.Client(transport=httpx.MockTransport(answer), headers={"X-Api-Key": "secret"})
    return parks.ParkService(client)


def test_reads_every_page_and_keeps_the_key_out_of_addresses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(parks, "PAUSE_S", 0)
    seen: list[httpx.Request] = []
    assert len(service("900", seen).fetch_all("parks")) == 4
    assert len(seen) == 2
    assert all("secret" not in str(request.url) for request in seen)


def test_stops_before_the_key_is_used_up(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(parks, "PAUSE_S", 0)
    with pytest.raises(parks.QuotaReached):
        service("40", []).fetch_all("parks")


def test_reads_the_key_from_the_env_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(parks.KEY_NAME, raising=False)
    monkeypatch.setattr(parks, "ENV_FILE", tmp_path / ".env")
    assert parks.read_key() is None
    (tmp_path / ".env").write_text("# mine\nNPS_API_KEY=\n")
    assert parks.read_key() is None
    (tmp_path / ".env").write_text("OTHER=1\nNPS_API_KEY=abc123\n")
    assert parks.read_key() == "abc123"
