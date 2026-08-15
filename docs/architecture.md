# Architecture of the self-hosted edition

This describes `backend/`, the optional FastAPI, Kafka and PostGIS stack. The public site is static and does not
use it: see the [README](../README.md).

## Processes

| Process | Reads | Writes |
| --- | --- | --- |
| **API** (`app.main`) | PostgreSQL, Redis, on-demand providers | Trails and searched locations, cache |
| **Ingestion worker** (`app.workers.ingest`) | Scheduled providers, monitored locations | Kafka, job health |
| **Processor** (`app.workers.process`) | Kafka | PostgreSQL, Redis notices |
| **Frontend** | API, public tile services | Browser storage |

There are two paths for data, chosen by how it is used:

- **Scheduled.** Forecasts for monitored destinations, space weather and imagery times are the same
  for every user, so they are polled once and go through Kafka.
- **On demand.** A forecast for the point someone clicked, or trails near them, cannot be known in
  advance. The API fetches these and caches them.

## Backend layers

`api` validates requests and calls `services`. Services combine `providers` (external APIs),
`repositories` (SQL) and `algorithms` (pure functions). Route handlers contain no SQL or scoring, and
algorithms do no I/O, which is why they can be tested without mocks. `services/container.py` wires
everything together once per process.

## Why these components

**Kafka** separates fetching from storing. If PostgreSQL is down, the processor retries and events
wait in the topic instead of being lost. Processing can be replayed or scaled by partition without
polling providers again. At this data volume a scheduled job writing straight to the database would
also work. Kafka earns its place through replay, isolation and the clear contract between the two
sides, at the cost of one more service to run.

**PostGIS** answers questions plain SQL cannot: trails and destinations within a true ground
distance, whether an area was already downloaded, which trailhead is nearest to a line, and how long
a trail is. It also merges trail sections that arrive in separate downloads. Radius searches use GiST
indexes on the `geography` cast.

**Redis** holds state that may be lost: cached responses, rate limits, the Open-Meteo call budget
and update notices. If it is down, requests continue without a cache.

**Two map engines** because neither covers both needs. See [map rendering](map-rendering.md).

## Failure behaviour

| Failure | Result |
| --- | --- |
| Provider down, cached copy exists | Old data is returned with `stale: true`, and the interface says so |
| Provider down, nothing cached | HTTP 503 naming the provider. Other features are unaffected |
| Photon down | Search falls back to Open-Meteo's GeoNames index |
| Terrain tiles down | Elevation falls back to Copernicus data through Open-Meteo |
| Overpass busy | The next configured server is tried |
| Workers stopped | The API asks NOAA and imagery providers directly |
| Redis down | No caching, limits or live updates |
| PostgreSQL down | Health check fails. The processor waits and retries |

Providers get a timeout, up to three attempts with jittered backoff, and `Retry-After` is honoured.
Client errors are not retried.

## Database

| Table | Key | Purpose |
| --- | --- | --- |
| `locations` | `id`, unique `source_ref` | Search results and monitored destinations |
| `trails` | `id`, GIN on `osm_refs` | Trail lines, length and elevation profile |
| `outdoor_features` | unique `osm_ref` | Peaks, lakes, trailheads |
| `trail_areas` | `id` | Areas already downloaded from OpenStreetMap |
| `weather_current` | `(location_id, time)` | 30 days of conditions |
| `weather_forecasts` | `(location_id, time)` | Latest forecast for each hour |
| `aurora_forecasts`, `kp_index`, `solar_wind` | time | Space weather |
| `imagery_products` | `layer_id` | Available time steps for each layer |
| `processed_events` | `event_id` | Deduplication |
| `provider_status` | `job` | Health of each ingestion job |

The processor deletes expired rows hourly. Retention periods are in `repositories/environment.py`.

## Scoring

**Hiking** (`algorithms/hiking.py`). Temperature, wind, precipitation, visibility and cloud each map
to 0-100 through a curve. A factor's score is half its average over the hike and half its worst hour.
Missing factors are left out and their weight is shared. Any severe hazard, such as thunderstorms or
gusts of 75 km/h, caps the total at 25. For trails, each hour uses the worst value found along the
route.

**Aurora** (`algorithms/aurora.py`). Activity, clear sky, darkness and moonlight are multiplied,
because any one of them can prevent a sighting. Activity comes from NOAA's OVATION grid within 90
minutes of its valid time, and from forecast Kp against geomagnetic latitude after that.

The curves are reasoned judgement, not fitted models.

## Assistant

A question is matched to an intent, and only the data that intent needs is loaded. Both engines
receive exactly those facts. The rule engine fills in sentences. Claude gets the facts as JSON and is
told to use nothing else. If Claude fails before writing anything, the rules answer instead.

## Security

- The Anthropic key exists only in the backend and is stored as a secret type that does not print.
- All input is validated. SQL uses bound parameters.
- Error responses never include upstream bodies or stack traces.
- Requests are limited per client address, with a lower limit for the assistant. Behind a reverse
  proxy, run Uvicorn with `--forwarded-allow-ips` or every visitor shares one limit.
- Compose publishes ports on localhost only, and its database password is for development.

## Deployment

The images build independently. The frontend needs `NEXT_PUBLIC_API_URL` at build time, and the API
needs that site in `CORS_ORIGINS`.

GitHub Pages cannot host this project: it serves static files and cannot run Python, PostgreSQL,
Redis or Kafka. Free tiers change often, so check current terms before relying on one.

| Part | Options with a free tier | What to watch for |
| --- | --- | --- |
| Frontend | Vercel, Netlify, Cloudflare | Hobby plans may exclude commercial use |
| API and workers | A small always-on VM, such as Oracle Cloud's free tier | Services that sleep when idle stop the workers |
| PostgreSQL | Neon, Supabase | Both offer PostGIS. Storage is limited |
| Redis | Upstash | Request quotas. Pub/sub support is required |
| Kafka | Self-hosted on the same VM | Free managed Kafka is rare |

The simplest realistic setup is one VM running this Compose file behind a TLS proxy, with the
frontend on a static-friendly host. Before exposing it, change the database password, set
`HTTP_USER_AGENT`, and add backups.
