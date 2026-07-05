"""Print the OpenAPI document used to generate the frontend's types."""

import json

from pydantic import TypeAdapter

from app.core.config import Settings
from app.main import create_app
from app.schemas.assistant import ChatEvent


def main() -> None:
    document = create_app(Settings()).openapi()
    # Streamed events are not part of any response model, so add them explicitly.
    events = TypeAdapter(ChatEvent).json_schema(ref_template="#/components/schemas/{model}")
    document["components"]["schemas"].update(events.pop("$defs"))
    document["components"]["schemas"]["ChatEvent"] = events
    print(json.dumps(document, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
