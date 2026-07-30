from datetime import UTC, datetime

import httpx
import numpy as np
import pytest

from trailsight_pipeline.fields import FIELDS, TRACE_MM_PER_HOUR, Channel, manifest, render
from trailsight_pipeline.gfs import Variable, latest_cycle, parse_index

INDEX = """\
1:0:d=2026122712:PRMSL:mean sea level:6 hour fcst:
2:1000:d=2026122712:TMP:2 m above ground:6 hour fcst:
3:2500:d=2026122712:UGRD:10 m above ground:6 hour fcst:
4:2500:d=2026122712:VGRD:10 m above ground:6 hour fcst:
5:4000:d=2026122712:PRATE:surface:0-6 hour ave fcst:
6:5000:d=2026122712:PRATE:surface:6 hour fcst:
"""
TEMPERATURE = Variable("TMP", "2 m above ground")
RAIN = Variable("PRATE", "surface")


def test_index_gives_byte_ranges_of_instantaneous_fields() -> None:
    ranges = parse_index(INDEX, [TEMPERATURE, Variable("UGRD", "10 m above ground"), RAIN])
    assert ranges[TEMPERATURE].header == "bytes=1000-2499"
    # Fields that share an offset must not produce an empty range.
    assert ranges[Variable("UGRD", "10 m above ground")].header == "bytes=2500-3999"
    # The six-hour average is skipped, and the last field runs to the end of the file.
    assert ranges[RAIN].header == "bytes=5000-"


def test_missing_field_is_an_error() -> None:
    with pytest.raises(ValueError, match="SNOD"):
        parse_index(INDEX, [Variable("SNOD", "surface")])


def test_newest_complete_run_is_used() -> None:
    def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200 if "/06/" in request.url.path else 404)

    client = httpx.Client(transport=httpx.MockTransport(respond))
    now = datetime(2026, 12, 27, 19, 40, tzinfo=UTC)
    assert latest_cycle(client, 72, now) == datetime(2026, 12, 27, 6, tzinfo=UTC)


@pytest.mark.parametrize("channel", [c for f in FIELDS for c in f.channels])
def test_channels_round_trip_within_one_step(channel: Channel) -> None:
    values = np.linspace(channel.low, channel.high, 500, dtype=np.float32)
    encoded = channel.encode(values)
    assert np.all(np.diff(encoded.astype(int)) >= 0)
    again = channel.encode(channel.decode(encoded))
    assert np.abs(again.astype(int) - encoded.astype(int)).max() <= 1


def test_out_of_range_and_missing_values_are_safe() -> None:
    encoded = Channel(0, 100).encode(np.array([-5, 500, np.nan], dtype=np.float32))
    assert encoded.tolist() == [0, 255, 0]


def test_faint_model_drizzle_is_removed() -> None:
    field = next(f for f in FIELDS if f.id == "precipitation")
    rate = np.array([[TRACE_MM_PER_HOUR / 2, 5.0]], dtype=np.float32) / 3600
    pixels = np.asarray(render(field, {v: rate for v in field.variables}))
    assert pixels[0, 0, 0] == 0
    assert pixels[0, 1, 0] > 0


def test_manifest_times_follow_the_model_run() -> None:
    fields = manifest(datetime(2026, 12, 27, 18, tzinfo=UTC))["fields"]
    assert isinstance(fields, list)
    for field in fields:
        times = [frame["time"] for frame in field["frames"]]
        assert times == sorted(times)
        assert times[0] == "2026-12-27T18:00:00+00:00"
        assert times[-1] == "2026-12-30T18:00:00+00:00"
