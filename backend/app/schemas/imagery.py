from pydantic import AwareDatetime, BaseModel, Field


class ImageryFrame(BaseModel):
    time: AwareDatetime
    urls: list[str] = Field(
        description="Web Mercator tile templates, drawn in order. They use {z}/{x}/{y} or "
        "{bbox-epsg-3857}."
    )


class ImageryProduct(BaseModel):
    """The time steps currently published for one raster layer, oldest first."""

    layer_id: str
    provider: str
    frames: list[ImageryFrame]
