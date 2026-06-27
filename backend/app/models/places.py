from datetime import datetime
from typing import Any

from geoalchemy2 import Geometry, WKBElement
from sqlalchemy import CheckConstraint, Computed, Identity, Index, Text, func, text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


def _geometry(kind: str) -> Geometry:
    # Indexes are declared per table, on the geography cast that distance queries use.
    return Geometry(kind, srid=4326, spatial_index=False)


class LocationRow(Base):
    """A place someone searched for, or a destination the pipeline monitors."""

    __tablename__ = "locations"
    __table_args__ = (
        Index("ix_locations_geography", text("(geom::geography)"), postgresql_using="gist"),
        Index("ix_locations_monitored", "id", postgresql_where=text("monitored")),
    )

    id: Mapped[int] = mapped_column(Identity(), primary_key=True)
    source_ref: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    kind: Mapped[str]
    region: Mapped[str | None]
    country: Mapped[str | None]
    latitude: Mapped[float]
    longitude: Mapped[float]
    elevation_m: Mapped[float | None]
    monitored: Mapped[bool] = mapped_column(server_default=text("false"))
    activities: Mapped[list[str]] = mapped_column(ARRAY(Text), server_default=text("'{}'"))
    geom: Mapped[WKBElement] = mapped_column(
        _geometry("POINT"),
        Computed("ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)", persisted=True),
    )
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class TrailRow(Base):
    __tablename__ = "trails"
    __table_args__ = (
        Index("ix_trails_geography", text("(geom::geography)"), postgresql_using="gist"),
        Index("ix_trails_osm_refs", "osm_refs", postgresql_using="gin"),
        CheckConstraint("length_m >= 0", name="length_not_negative"),
    )

    id: Mapped[int] = mapped_column(Identity(), primary_key=True)
    osm_refs: Mapped[list[str]] = mapped_column(ARRAY(Text))
    name: Mapped[str]
    difficulty: Mapped[str | None]
    surface: Mapped[str | None]
    geom: Mapped[WKBElement] = mapped_column(_geometry("MULTILINESTRING"))
    length_m: Mapped[float]
    # Filled in the first time a trail is opened, from the elevation provider.
    elevation_gain_m: Mapped[float | None]
    elevation_loss_m: Mapped[float | None]
    profile: Mapped[list[dict[str, Any]] | None]
    profile_provider: Mapped[str | None]
    profiled_at: Mapped[datetime | None]
    fetched_at: Mapped[datetime]


class OutdoorFeatureRow(Base):
    __tablename__ = "outdoor_features"
    __table_args__ = (
        Index("ix_outdoor_features_geography", text("(geom::geography)"), postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(Identity(), primary_key=True)
    osm_ref: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    kind: Mapped[str]
    latitude: Mapped[float]
    longitude: Mapped[float]
    elevation_m: Mapped[float | None]
    geom: Mapped[WKBElement] = mapped_column(
        _geometry("POINT"),
        Computed("ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)", persisted=True),
    )
    fetched_at: Mapped[datetime]


class TrailAreaRow(Base):
    """An area already downloaded from OpenStreetMap, so it is not requested again."""

    __tablename__ = "trail_areas"
    __table_args__ = (Index("ix_trail_areas_area", "area", postgresql_using="gist"),)

    id: Mapped[int] = mapped_column(Identity(), primary_key=True)
    area: Mapped[WKBElement] = mapped_column(_geometry("POLYGON"))
    fetched_at: Mapped[datetime]
