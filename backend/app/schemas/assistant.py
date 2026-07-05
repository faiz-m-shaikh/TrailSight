from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field

from app.schemas.common import Latitude, Longitude, SourceMeta


class Place(BaseModel):
    name: str = Field(max_length=200)
    latitude: Latitude
    longitude: Longitude


class ChatContext(BaseModel):
    """What the user is looking at. The server fetches the matching data itself."""

    place: Place | None = None
    trail_id: int | None = None
    selected_time: AwareDatetime | None = None
    map_mode: Literal["2d", "terrain", "globe"] = "2d"
    active_layers: list[str] = Field(default=[], max_length=20)
    comparison: list[Place] = Field(default=[], max_length=4)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[ChatMessage] = Field(default=[], max_length=12)
    context: ChatContext = ChatContext()


class MetaEvent(BaseModel):
    type: Literal["meta"] = "meta"
    engine: Literal["rules", "claude"]
    sources: list[SourceMeta]
    generated_at: datetime


class DeltaEvent(BaseModel):
    type: Literal["delta"] = "delta"
    text: str


class ErrorEvent(BaseModel):
    type: Literal["error"] = "error"
    message: str


class DoneEvent(BaseModel):
    type: Literal["done"] = "done"


ChatEvent = Annotated[MetaEvent | DeltaEvent | ErrorEvent | DoneEvent, Field(discriminator="type")]
