"""initial schema

Revision ID: 0001
Revises:
"""

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.create_table(
        "aurora_forecasts",
        sa.Column("valid_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("grid", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("valid_at", name=op.f("pk_aurora_forecasts")),
    )
    op.create_table(
        "imagery_products",
        sa.Column("layer_id", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("frames", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("layer_id", name=op.f("pk_imagery_products")),
    )
    op.create_table(
        "kp_index",
        sa.Column("time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("kp", sa.Double(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("noaa_scale", sa.String(), nullable=True),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kp BETWEEN 0 AND 9", name=op.f("ck_kp_index_kp_range")),
        sa.PrimaryKeyConstraint("time", name=op.f("pk_kp_index")),
    )
    op.create_table(
        "locations",
        sa.Column("id", sa.Integer(), sa.Identity(always=False), nullable=False),
        sa.Column("source_ref", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("region", sa.String(), nullable=True),
        sa.Column("country", sa.String(), nullable=True),
        sa.Column("latitude", sa.Double(), nullable=False),
        sa.Column("longitude", sa.Double(), nullable=False),
        sa.Column("elevation_m", sa.Double(), nullable=True),
        sa.Column("monitored", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "activities",
            postgresql.ARRAY(sa.Text()),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column(
            "geom",
            Geometry(
                geometry_type="POINT",
                srid=4326,
                dimension=2,
                spatial_index=False,
                from_text="ST_GeomFromEWKT",
                name="geometry",
                nullable=False,
            ),
            sa.Computed("ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)", persisted=True),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_locations")),
        sa.UniqueConstraint("source_ref", name=op.f("uq_locations_source_ref")),
    )
    op.create_index(
        "ix_locations_geography",
        "locations",
        [sa.literal_column("(geom::geography)")],
        unique=False,
        postgresql_using="gist",
    )
    op.create_index(
        "ix_locations_monitored",
        "locations",
        ["id"],
        unique=False,
        postgresql_where=sa.text("monitored"),
    )
    op.create_table(
        "outdoor_features",
        sa.Column("id", sa.Integer(), sa.Identity(always=False), nullable=False),
        sa.Column("osm_ref", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("latitude", sa.Double(), nullable=False),
        sa.Column("longitude", sa.Double(), nullable=False),
        sa.Column("elevation_m", sa.Double(), nullable=True),
        sa.Column(
            "geom",
            Geometry(
                geometry_type="POINT",
                srid=4326,
                dimension=2,
                spatial_index=False,
                from_text="ST_GeomFromEWKT",
                name="geometry",
                nullable=False,
            ),
            sa.Computed("ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)", persisted=True),
            nullable=False,
        ),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_outdoor_features")),
        sa.UniqueConstraint("osm_ref", name=op.f("uq_outdoor_features_osm_ref")),
    )
    op.create_index(
        "ix_outdoor_features_geography",
        "outdoor_features",
        [sa.literal_column("(geom::geography)")],
        unique=False,
        postgresql_using="gist",
    )
    op.create_table(
        "processed_events",
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("topic", sa.String(), nullable=False),
        sa.Column(
            "processed_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("event_id", name=op.f("pk_processed_events")),
    )
    op.create_index(
        op.f("ix_processed_events_processed_at"), "processed_events", ["processed_at"], unique=False
    )
    op.create_table(
        "provider_status",
        sa.Column("job", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_failure_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("job", name=op.f("pk_provider_status")),
    )
    op.create_table(
        "solar_wind",
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("speed_km_s", sa.Double(), nullable=True),
        sa.Column("bt_nt", sa.Double(), nullable=True),
        sa.Column("bz_nt", sa.Double(), nullable=True),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("observed_at", name=op.f("pk_solar_wind")),
    )
    op.create_table(
        "trail_areas",
        sa.Column("id", sa.Integer(), sa.Identity(always=False), nullable=False),
        sa.Column(
            "area",
            Geometry(
                geometry_type="POLYGON",
                srid=4326,
                dimension=2,
                spatial_index=False,
                from_text="ST_GeomFromEWKT",
                name="geometry",
                nullable=False,
            ),
            nullable=False,
        ),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trail_areas")),
    )
    op.create_index(
        "ix_trail_areas_area", "trail_areas", ["area"], unique=False, postgresql_using="gist"
    )
    op.create_table(
        "trails",
        sa.Column("id", sa.Integer(), sa.Identity(always=False), nullable=False),
        sa.Column("osm_refs", postgresql.ARRAY(sa.Text()), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("difficulty", sa.String(), nullable=True),
        sa.Column("surface", sa.String(), nullable=True),
        sa.Column(
            "geom",
            Geometry(
                geometry_type="MULTILINESTRING",
                srid=4326,
                dimension=2,
                spatial_index=False,
                from_text="ST_GeomFromEWKT",
                name="geometry",
                nullable=False,
            ),
            nullable=False,
        ),
        sa.Column("length_m", sa.Double(), nullable=False),
        sa.Column("elevation_gain_m", sa.Double(), nullable=True),
        sa.Column("elevation_loss_m", sa.Double(), nullable=True),
        sa.Column("profile", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("profile_provider", sa.String(), nullable=True),
        sa.Column("profiled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("length_m >= 0", name=op.f("ck_trails_length_not_negative")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trails")),
    )
    op.create_index(
        "ix_trails_geography",
        "trails",
        [sa.literal_column("(geom::geography)")],
        unique=False,
        postgresql_using="gist",
    )
    op.create_index(
        "ix_trails_osm_refs", "trails", ["osm_refs"], unique=False, postgresql_using="gin"
    )
    op.create_table(
        "weather_current",
        sa.Column("location_id", sa.Integer(), nullable=False),
        sa.Column("time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("temperature_c", sa.Double(), nullable=True),
        sa.Column("apparent_temperature_c", sa.Double(), nullable=True),
        sa.Column("humidity_pct", sa.Double(), nullable=True),
        sa.Column("precipitation_mm", sa.Double(), nullable=True),
        sa.Column("rain_mm", sa.Double(), nullable=True),
        sa.Column("snowfall_cm", sa.Double(), nullable=True),
        sa.Column("weather_code", sa.Integer(), nullable=True),
        sa.Column("pressure_hpa", sa.Double(), nullable=True),
        sa.Column("cloud_cover_pct", sa.Double(), nullable=True),
        sa.Column("wind_speed_kmh", sa.Double(), nullable=True),
        sa.Column("wind_direction_deg", sa.Double(), nullable=True),
        sa.Column("wind_gust_kmh", sa.Double(), nullable=True),
        sa.ForeignKeyConstraint(
            ["location_id"],
            ["locations.id"],
            name=op.f("fk_weather_current_location_id"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("location_id", "time", name=op.f("pk_weather_current")),
    )
    op.create_index("ix_weather_current_time", "weather_current", ["time"], unique=False)
    op.create_table(
        "weather_forecasts",
        sa.Column("location_id", sa.Integer(), nullable=False),
        sa.Column("time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("precipitation_probability_pct", sa.Double(), nullable=True),
        sa.Column("snow_depth_m", sa.Double(), nullable=True),
        sa.Column("cloud_cover_low_pct", sa.Double(), nullable=True),
        sa.Column("cloud_cover_mid_pct", sa.Double(), nullable=True),
        sa.Column("cloud_cover_high_pct", sa.Double(), nullable=True),
        sa.Column("visibility_m", sa.Double(), nullable=True),
        sa.Column("uv_index", sa.Double(), nullable=True),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("temperature_c", sa.Double(), nullable=True),
        sa.Column("apparent_temperature_c", sa.Double(), nullable=True),
        sa.Column("humidity_pct", sa.Double(), nullable=True),
        sa.Column("precipitation_mm", sa.Double(), nullable=True),
        sa.Column("rain_mm", sa.Double(), nullable=True),
        sa.Column("snowfall_cm", sa.Double(), nullable=True),
        sa.Column("weather_code", sa.Integer(), nullable=True),
        sa.Column("pressure_hpa", sa.Double(), nullable=True),
        sa.Column("cloud_cover_pct", sa.Double(), nullable=True),
        sa.Column("wind_speed_kmh", sa.Double(), nullable=True),
        sa.Column("wind_direction_deg", sa.Double(), nullable=True),
        sa.Column("wind_gust_kmh", sa.Double(), nullable=True),
        sa.ForeignKeyConstraint(
            ["location_id"],
            ["locations.id"],
            name=op.f("fk_weather_forecasts_location_id"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("location_id", "time", name=op.f("pk_weather_forecasts")),
    )
    op.create_index("ix_weather_forecasts_time", "weather_forecasts", ["time"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_weather_forecasts_time", table_name="weather_forecasts")
    op.drop_table("weather_forecasts")
    op.drop_index("ix_weather_current_time", table_name="weather_current")
    op.drop_table("weather_current")
    op.drop_index("ix_trails_osm_refs", table_name="trails", postgresql_using="gin")
    op.drop_index("ix_trails_geography", table_name="trails", postgresql_using="gist")
    op.drop_table("trails")
    op.drop_index("ix_trail_areas_area", table_name="trail_areas", postgresql_using="gist")
    op.drop_table("trail_areas")
    op.drop_table("solar_wind")
    op.drop_table("provider_status")
    op.drop_index(op.f("ix_processed_events_processed_at"), table_name="processed_events")
    op.drop_table("processed_events")
    op.drop_index(
        "ix_outdoor_features_geography", table_name="outdoor_features", postgresql_using="gist"
    )
    op.drop_table("outdoor_features")
    op.drop_index(
        "ix_locations_monitored", table_name="locations", postgresql_where=sa.text("monitored")
    )
    op.drop_index("ix_locations_geography", table_name="locations", postgresql_using="gist")
    op.drop_table("locations")
    op.drop_table("kp_index")
    op.drop_table("imagery_products")
    op.drop_table("aurora_forecasts")
