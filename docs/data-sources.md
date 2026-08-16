# Data sources

The list shown to visitors, with licences, is in `frontend/src/ui/SourcesTab.tsx`.

## Why these

- **Satellite: Sentinel-2 cloudless 2024 by EOX and NASA Blue Marble.** The 2016 edition has a freer licence, but shows
  clouds over the Himalaya, Kilimanjaro and other high mountains. Later ones allow non-commercial use only.
- **Aerial photographs: national mapping agencies.** USGS (public domain), swisstopo (open data), IGN France
  (Licence Ouverte), basemap.at and IGN España (CC BY 4.0). Each is asked only inside its own country.
- **Paths for drawing: OpenFreeMap tiles**, which are served from a CDN. Asking the volunteer-run
  Overpass servers for every route would be unfair to them.
- **Light pollution: the World Atlas of Artificial Night Sky Brightness** (Falchi and others, 2016), the published
  reference. It is CC BY-NC 4.0 since 2019. Its brightness is turned into a Bortle class with the limits that amateur
  astronomers commonly use, because the scale itself is a description in words.
- **Radar: NOAA nowCOAST**, public domain. RainViewer is limited to personal and educational use.
- **Search index: GeoNames**, which publishes full downloads for this purpose. Wikidata asks automated clients
  for a contact address.
- **Photos: Wikimedia Commons**, only with open licences and a known author, each credited where it is shown. Where nobody
  has published one, the place is shown from above, from USGS (public domain) or Sentinel-2 cloudless by EOX.
- **OpenStreetMap credit stays on the map**, because its licence asks for it there.
- **Base, middle and summit: our own calculation** from forecast models, each asked for the exact height. Sites such as
  mountain-forecast.com protect their forecasts, so nothing is taken from them.
- **Summit wind** is the forecast wind of the open air at that height, read between pressure levels. The gusts of world
  models are too low on peaks, so in the United States the grid of the National Weather Service raises them.
- **Tribal land: Bureau of Indian Affairs** rather than the Census, because it holds the land records themselves. Other
  land with limited access is left out: that data also lists farms and easements, which looked like closed land.
- **European warnings: MeteoAlarm**, copied by a job because browsers may not read it. Each shows when it was copied.
  The Dutch feed is left out for its size.
- **Fires outside the United States: NASA FIRMS.** Satellites see heat, which can also be farming or industry, and the
  site says so.
- **Park road closures: the notices themselves.** The Park Service also has a feed of road events, but its
  entries were from 2023 and 2024.
- **Links to other sites** are only kept where a licence asks for one: OpenStreetMap, photos, Wikipedia texts and the
  list of sources.
- **Trail queries: the Overpass server of Private.coffee**, which allows any website without registration. overpass-api.de
  discourages websites and requires an e-mail address on them.
- **No drive times.** The free routing server of FOSSGIS has the same requirement.
- **Permits: the National Park Service**, in its own words. For a few well-known hikes elsewhere they were looked up by hand
  (`permit` in `frontend/scripts/hikes/hikes.json`).
- **Well-known hikes** are traced along OpenStreetMap paths by `frontend/scripts/hikes`. A distance is called official
  only with a link to the page that states it.

## What is official, and where

| | United States | Canada | Europe | Elsewhere |
| --- | --- | --- | --- | --- |
| Forecast at every height | yes | yes | yes | yes |
| Forecast in the weather service's own words | NWS | | | |
| Weather warnings | NWS | Environment Canada | MeteoAlarm, a few hours old at most | |
| Avalanche danger | Avalanche.org centers | Avalanche Canada | EAWS, 17 countries | |
| Closures and park notices | National Park Service | | | |
| Tribal and First Nations land | Bureau of Indian Affairs | Natural Resources Canada | | |
| Permits, fees and park parking | National Park Service | | | |
| Wildfires | NIFC | NASA satellites | NASA satellites | NASA satellites |
| Storms, floods, eruptions, quakes | GDACS | GDACS | GDACS | GDACS |
| River level, measured snow | USGS, USDA | | | |
| Air quality | EPA AirNow | Copernicus | Copernicus | Copernicus |

The forecast comes from the models of the national weather services, through Open-Meteo. It was compared with the grid
of the National Weather Service at ten hikes over three days: temperatures differed by 1.9 °C on average,
mostly on the cold side. Gusts could be far too low on exposed summits, which is why the official wind is used wherever
it is stronger. Outside the United States there is no such correction.

## Known limits

- It is a planning aid. Trail damage and ice are not known anywhere, and closures only for US national parks.
- A road or trail is marked closed when a park notice names it, even if only a part is closed.
- Conditions describe today. Only the forecast looks ahead.
- Records of tribal land can be incomplete. No note does not prove open access.
- Permits outside the US national parks are only known for a few of the well-known hikes, and rules change.
- The state of the ground is estimated from the weather model. Where a USDA snow station is near, its measurement is shown.
- Trail details are as good as OpenStreetMap.
- Light pollution is from 2015. It lies within one Bortle class at 28 of 30 places whose class is widely reported.
