"""Time-indexed raster imagery. Only metadata passes through the backend; browsers load the
tiles directly from each provider's public CDN."""

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from xml.etree import ElementTree

import httpx

from app.core.errors import ProviderError
from app.core.http import ProviderClient
from app.schemas.imagery import ImageryFrame, ImageryProduct

GIBS_BASE = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best"
RAINVIEWER_INDEX = "https://api.rainviewer.com/public/weather-maps.json"
NOWCOAST_WMS = "https://nowcoast.noaa.gov/geoserver/observations/lightning_detection/ows"


@dataclass(frozen=True)
class GibsProduct:
    layer_id: str
    gibs_layers: tuple[str, ...]
    matrix_set: str
    extension: str
    step: timedelta
    frame_count: int


GIBS_PRODUCTS = (
    GibsProduct(
        "satellite_true_color",
        ("VIIRS_NOAA20_CorrectedReflectance_TrueColor",),
        "GoogleMapsCompatible_Level9",
        "jpg",
        timedelta(days=1),
        14,
    ),
    GibsProduct(
        "snow_cover",
        ("VIIRS_NOAA20_NDSI_Snow_Cover",),
        "GoogleMapsCompatible_Level8",
        "png",
        timedelta(days=1),
        14,
    ),
    GibsProduct(
        "satellite_clouds",
        ("GOES-East_ABI_GeoColor", "GOES-West_ABI_GeoColor"),
        "GoogleMapsCompatible_Level7",
        "png",
        timedelta(minutes=10),
        36,
    ),
    GibsProduct(
        "satellite_precipitation",
        ("IMERG_Precipitation_Rate_30min",),
        "GoogleMapsCompatible_Level6",
        "png",
        timedelta(minutes=30),
        24,
    ),
)


class GibsProvider:
    name = "NASA GIBS"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http)

    async def product(self, spec: GibsProduct) -> ImageryProduct:
        """Frames available from every satellite in the product."""
        now = datetime.now(UTC)
        window_start = now - spec.step * (spec.frame_count + 1) - timedelta(days=1)
        available: set[datetime] | None = None
        for layer in spec.gibs_layers:
            url = (
                f"{GIBS_BASE}/1.0.0/{layer}/default/{spec.matrix_set}/all/"
                f"{window_start:%Y-%m-%d}--{now + timedelta(days=1):%Y-%m-%d}.xml"
            )
            response = await self._client.request("GET", url)
            try:
                times = set(parse_time_domain(response.text, spec.step))
            except (ElementTree.ParseError, ValueError) as exc:
                raise ProviderError(self.name, "unreadable time domain") from exc
            available = times if available is None else available & times

        # A daily mosaic is still filling in until its UTC day is over.
        complete = [t for t in sorted(available or ()) if t + _coverage(spec.step) <= now]
        if not complete:
            raise ProviderError(self.name, f"no recent imagery for {spec.layer_id}")
        frames = [
            ImageryFrame(
                time=t, urls=[_gibs_tile_url(layer, spec, t) for layer in spec.gibs_layers]
            )
            for t in complete[-spec.frame_count :]
        ]
        return ImageryProduct(layer_id=spec.layer_id, provider=self.name, frames=frames)


class RainViewerProvider:
    name = "RainViewer"
    layer_id = "radar"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http)

    async def product(self) -> ImageryProduct:
        payload = await self._client.get_json(RAINVIEWER_INDEX)
        try:
            frames = parse_radar_frames(payload)
        except (KeyError, TypeError, ValueError) as exc:
            raise ProviderError(self.name, "response did not match the expected format") from exc
        if not frames:
            raise ProviderError(self.name, "no radar frames are published")
        return ImageryProduct(layer_id=self.layer_id, provider=self.name, frames=frames)


class NowCoastProvider:
    """Cloud-to-ground lightning strike density over 15 minutes, from NOAA nowCOAST."""

    name = "NOAA nowCOAST"
    layer_id = "lightning"
    wms_layer = "ldn_lightning_strike_density"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http)

    async def product(self) -> ImageryProduct:
        params = {"service": "WMS", "version": "1.3.0", "request": "GetCapabilities"}
        response = await self._client.request("GET", NOWCOAST_WMS, params=params)
        times = parse_wms_times(response.text)
        if not times:
            raise ProviderError(self.name, "no lightning time steps are published")
        frames = [ImageryFrame(time=t, urls=[self._tile_url(t)]) for t in times]
        return ImageryProduct(layer_id=self.layer_id, provider=self.name, frames=frames)

    def _tile_url(self, time: datetime) -> str:
        return (
            f"{NOWCOAST_WMS}?service=WMS&version=1.3.0&request=GetMap&layers={self.wms_layer}"
            "&styles=&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256"
            f"&time={time:%Y-%m-%dT%H:%M:%SZ}&bbox={{bbox-epsg-3857}}"
        )


def parse_time_domain(xml: str, step: timedelta) -> list[datetime]:
    """Expand a WMTS time domain such as `2026-12-01/2026-12-28/P1D` into time steps."""
    times: list[datetime] = []
    for element in ElementTree.fromstring(xml).iter():
        if not element.tag.endswith("Domain") or not (element.text or "").strip():
            continue
        for interval in (element.text or "").split(","):
            bounds = interval.strip().split("/")
            start = _gibs_time(bounds[0])
            end = _gibs_time(bounds[1]) if len(bounds) > 1 else start
            while start <= end:
                times.append(start)
                start += step
    return times


def parse_radar_frames(payload: dict[str, Any]) -> list[ImageryFrame]:
    # Suffix: 256 px tiles, colour scheme 2, smoothed, snow shown separately.
    return [
        ImageryFrame(
            time=datetime.fromtimestamp(frame["time"], UTC),
            urls=[f"{payload['host']}{frame['path']}/256/{{z}}/{{x}}/{{y}}/2/1_1.png"],
        )
        for frame in payload["radar"]["past"]
    ]


def parse_wms_times(xml: str) -> list[datetime]:
    match = re.search(r'<Dimension name="time"[^>]*>([^<]+)</Dimension>', xml)
    if not match:
        return []
    return sorted(datetime.fromisoformat(value.strip()) for value in match[1].split(","))


def _coverage(step: timedelta) -> timedelta:
    return step if step >= timedelta(days=1) else timedelta(0)


def _gibs_time(value: str) -> datetime:
    if "T" in value:
        return datetime.fromisoformat(value).astimezone(UTC)
    day = date.fromisoformat(value)
    return datetime(day.year, day.month, day.day, tzinfo=UTC)


def _gibs_tile_url(layer: str, spec: GibsProduct, time: datetime) -> str:
    pattern = "%Y-%m-%d" if spec.step >= timedelta(days=1) else "%Y-%m-%dT%H:%M:%SZ"
    return (
        f"{GIBS_BASE}/{layer}/default/{time.strftime(pattern)}/{spec.matrix_set}"
        f"/{{z}}/{{y}}/{{x}}.{spec.extension}"
    )
