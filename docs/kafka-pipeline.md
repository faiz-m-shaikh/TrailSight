# Kafka pipeline

```mermaid
sequenceDiagram
  participant P as Provider
  participant I as Ingestion worker
  participant K as Kafka
  participant C as Processor
  participant D as PostgreSQL
  participant R as Redis
  participant B as Browser
  I->>P: Poll on a schedule
  I->>I: Validate and normalise
  I->>K: Publish event
  K->>C: Deliver
  C->>D: Event id and data, one transaction
  C->>R: Update notice
  C->>K: Commit offset
  R->>B: Server-sent event, through the API
  B->>B: Refetch the affected data
```

## Topics

| Topic | Partitions | Key | Default interval |
| --- | --- | --- | --- |
| `weather.current` | 3 | Location id | 1 hour |
| `weather.forecasts` | 3 | Location id | 1 hour |
| `aurora.forecasts` | 1 | `global` | 10 minutes |
| `spaceweather.observations` | 1 | `global` | 5 minutes |
| `imagery.metadata` | 1 | Layer id | 15 minutes |
| `environmental.dead-letter` | 1 | Original key | |

The key keeps events for one place or layer in order. Topics keep 48 hours, and the dead-letter topic
14 days. PostgreSQL has the durable copy.

`weather.current` is not called "observations" because Open-Meteo's current values come from models.

There is no `trails.updated` topic. Trail downloads answer a waiting user, so the API stores them
directly. An event nobody consumes would add nothing.

Set `KAFKA_TOPIC_PREFIX` to run several environments on one broker. The integration tests do this.

## Events

Every message has the same envelope around a payload typed by topic
(`app/messaging/events.py`):

```json
{
  "event_id": "b0c9e0de-6a55-5d39-8a55-3f0f1f1f9a43",
  "event_type": "weather.current",
  "schema_version": 1,
  "provider": "Open-Meteo",
  "coverage": { "latitude": 46.85, "longitude": -121.76 },
  "observed_at": "2026-08-14T20:15:00Z",
  "ingested_at": "2026-08-14T20:16:02Z",
  "valid_from": null,
  "valid_to": null,
  "payload": { "location_id": 12, "conditions": { "temperature_c": -17.7 } }
}
```

Consumers reject schema versions they do not know. Adding an optional field keeps the version. For a
breaking change, raise it and deploy consumers first.

## Delivery

Kafka delivers at least once. The effect on the database is once:

1. `event_id` is a hash of the topic, key, observation time and content. Polling an unchanged source
   gives the same id.
2. The processor inserts the id and the data in one transaction. If the id exists, it stops there.
3. The offset is committed after that transaction. A crash in between causes a redelivery, which
   step 2 absorbs.

