import asyncio

from alembic import context
from geoalchemy2 import alembic_helpers
from sqlalchemy import Connection

from app.core.config import get_settings
from app.database.session import create_engine
from app.models import Base


def include_object(obj: object, name: str | None, type_: str, reflected: bool, compare_to: object):  # type: ignore[no-untyped-def]
    # PostGIS images ship extra tables (tiger, topology) that are not ours to manage.
    if type_ == "table" and reflected and name not in Base.metadata.tables:
        return False
    return alembic_helpers.include_object(obj, name, type_, reflected, compare_to)


def run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        include_object=include_object,
        render_item=alembic_helpers.render_item,
    )
    with context.begin_transaction():
        context.run_migrations()


async def main() -> None:
    url = context.config.attributes.get("url") or get_settings().database_url
    engine = create_engine(url)
    async with engine.connect() as connection:
        await connection.run_sync(run_migrations)
        await connection.commit()
    await engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline migrations are not supported.")
asyncio.run(main())
