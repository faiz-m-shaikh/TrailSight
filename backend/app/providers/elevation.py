"""Ground elevation.

The primary source is the same Terrarium tile set the map renders, so profiles agree with
the terrain on screen. It blends USGS 3DEP in the United States with SRTM, EU-DEM, ArcticDEM
and others elsewhere. Open-Meteo's Copernicus DEM (90 m) is the fallback.
"""

import asyncio
import io
import math
from collections import OrderedDict
from collections.abc import Sequence

import httpx
from PIL import Image, UnidentifiedImageError

from app.algorithms.geo import Position
from app.core.errors import ProviderError
from app.core.http import ProviderClient

TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/elevation"

TILE_SIZE = 256
# About 13 m per pixel at 45 degrees latitude, near the native resolution of most sources.
SAMPLE_ZOOM = 13
MAX_MERCATOR_LAT = 85.0511
TILE_CACHE_SIZE = 64
OPEN_METEO_BATCH = 100

Tile = tuple[int, int]


class TerrariumElevationProvider:
    name = "Terrain Tiles"
    attribution = (
        "Terrain Tiles (Tilezen/Mapzen on AWS Open Data): USGS 3DEP, SRTM, GMTED2010, ETOPO1, "
        "ArcticDEM, EU-DEM and others"
    )

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http)
        self._tiles: OrderedDict[Tile, Image.Image] = OrderedDict()

    async def elevations(self, positions: Sequence[Position]) -> list[float]:
        if any(abs(lat) > MAX_MERCATOR_LAT for _, lat in positions):
            raise ProviderError(self.name, "no coverage at the poles")
        pixels = [_pixel(lon, lat) for lon, lat in positions]
        needed = sorted({tile for tile, _ in pixels})
        images = dict(zip(needed, await asyncio.gather(*map(self._tile, needed)), strict=True))
        return [decode_terrarium(images[tile].getpixel(offset)) for tile, offset in pixels]

    async def _tile(self, tile: Tile) -> Image.Image:
        if tile in self._tiles:
            self._tiles.move_to_end(tile)
            return self._tiles[tile]
        url = TERRARIUM_URL.format(z=SAMPLE_ZOOM, x=tile[0], y=tile[1])
        response = await self._client.request("GET", url)
        try:
            image = Image.open(io.BytesIO(response.content)).convert("RGB")
        except (UnidentifiedImageError, OSError) as exc:
            raise ProviderError(self.name, "returned an unreadable tile") from exc
        self._tiles[tile] = image
        if len(self._tiles) > TILE_CACHE_SIZE:
            self._tiles.popitem(last=False)
        return image


class OpenMeteoElevationProvider:
    name = "Open-Meteo Elevation"
    attribution = "Copernicus DEM GLO-90 via Open-Meteo.com"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http)

    async def elevations(self, positions: Sequence[Position]) -> list[float]:
        results: list[float] = []
        for start in range(0, len(positions), OPEN_METEO_BATCH):
            batch = positions[start : start + OPEN_METEO_BATCH]
            params = {
                "latitude": ",".join(f"{lat:.5f}" for _, lat in batch),
                "longitude": ",".join(f"{lon:.5f}" for lon, _ in batch),
            }
            payload = await self._client.get_json(OPEN_METEO_URL, params=params)
            values = payload.get("elevation") if isinstance(payload, dict) else None
            if not isinstance(values, list) or len(values) != len(batch):
                raise ProviderError(self.name, "response did not match the expected format")
            results.extend(float(v) for v in values)
        return results


def decode_terrarium(pixel: object) -> float:
    """Terrarium packs elevation in metres as (red * 256 + green + blue / 256) - 32768."""
    if not isinstance(pixel, tuple):
        raise TypeError("expected an RGB pixel")
    red, green, blue = pixel[:3]
    return float(red * 256 + green + blue / 256 - 32768)


def _pixel(lon: float, lat: float) -> tuple[Tile, tuple[int, int]]:
    size = TILE_SIZE * 2**SAMPLE_ZOOM
    x = (lon + 180) / 360 * size
    sine = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + sine) / (1 - sine)) / (4 * math.pi)) * size
    px, py = min(int(x), size - 1), min(int(y), size - 1)
    return (px // TILE_SIZE, py // TILE_SIZE), (px % TILE_SIZE, py % TILE_SIZE)
