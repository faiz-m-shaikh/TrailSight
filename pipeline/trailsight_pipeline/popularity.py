"""How well known each outdoor place is, from Wikidata (CC0).

    python -m trailsight_pipeline.popularity

Writes a cache that `trailsight_pipeline.places` merges into the search index. The number of
language editions that write about a place is an open measure of fame that covers trails, peaks,
waterfalls and parks alike. The site adds current reader numbers itself when someone searches.

Wikidata asks bulk users to register, so this uses the public copy run by the University of
Freiburg, with one query for each kind of place.
"""

import json
import logging
import re
import time
from pathlib import Path
from typing import Any

import httpx

logger = logging.getLogger(__name__)

SPARQL_URL = "https://qlever.dev/api/wikidata"
CACHE = Path(__file__).parents[1] / ".cache" / "popularity.json"
HEADERS = {"User-Agent": "place-index-build/1.0", "Accept": "application/sparql-results+json"}
PAUSE_S = 2

# Our kind, the Wikidata classes for it, and the fewest language editions for a place to count.
CLASSES: list[tuple[str, tuple[str, ...], int]] = [
    ("trail", ("Q2143825", "Q628179", "Q3485549", "Q7833036"), 1),
    ("waterfall", ("Q34038",), 1),
    ("park", ("Q46169", "Q34918903", "Q893775", "Q1761072", "Q3364347", "Q612741"), 2),
    ("canyon", ("Q150784", "Q2042028", "Q14944328"), 2),
    ("mountain", ("Q8502", "Q207326"), 9),
    ("mountain", ("Q8072", "Q169358", "Q332614", "Q674775"), 5),
    ("lake", ("Q23397", "Q211302", "Q204324"), 10),
    ("landmark", ("Q190429", "Q1437459", "Q35509", "Q177380", "Q2624046", "Q1131296"), 5),
    ("range", ("Q46831",), 10),
]

POINT = re.compile(r"POINT\((-?[\d.]+) (-?[\d.]+)\)", re.IGNORECASE)

PREFIXES = """
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
"""


def query(classes: tuple[str, ...], fewest: int) -> str:
    values = " ".join(f"wd:{item}" for item in classes)
    return f"""{PREFIXES}
    SELECT ?item ?name ?description (SAMPLE(?point) AS ?at) (MAX(?count) AS ?links) WHERE {{
      VALUES ?class {{ {values} }}
      ?item wdt:P31 ?class; wdt:P625 ?point; wikibase:sitelinks ?count; rdfs:label ?name.
      FILTER(?count >= {fewest})
      FILTER(LANG(?name) = "en")
      OPTIONAL {{ ?item schema:description ?description. FILTER(LANG(?description) = "en") }}
    }} GROUP BY ?item ?name ?description"""


def fetch_places(client: httpx.Client) -> list[dict[str, Any]]:
    places: dict[str, dict[str, Any]] = {}
    for kind, classes, fewest in CLASSES:
        response = client.get(SPARQL_URL, params={"query": query(classes, fewest)})
        response.raise_for_status()
        rows = response.json()["results"]["bindings"]
        for row in rows:
            point = POINT.search(row["at"]["value"])
            if not point:
                continue
            place = {
                "name": row["name"]["value"],
                "kind": kind,
                "longitude": round(float(point[1]), 4),
                "latitude": round(float(point[2]), 4),
                "description": row.get("description", {}).get("value", ""),
                "editions": int(row["links"]["value"]),
            }
            # The first class that lists a place is the one that describes it best.
            places.setdefault(row["item"]["value"], place)
        logger.info("%s: %d places", kind, len(rows))
        time.sleep(PAUSE_S)
    return list(places.values())


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    with httpx.Client(headers=HEADERS, timeout=90) as client:
        rows = fetch_places(client)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(rows, ensure_ascii=False))
    logger.info("%d places written to %s", len(rows), CACHE)


if __name__ == "__main__":
    main()
