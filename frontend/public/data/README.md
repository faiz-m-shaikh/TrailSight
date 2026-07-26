# Published data

- `places.json`: search index built from [GeoNames](https://www.geonames.org) (CC BY 4.0) by
  `python -m trailsight_pipeline.places`. Rebuild it when you want newer places.
- `fields/`: weather map built from NOAA GFS (public domain) by
  `python -m trailsight_pipeline.fields`. Not in Git, because it is out of date within days.
- `hikes.json`: well-known hikes, made by `npm run hikes` from `scripts/hikes/hikes.json` and OpenStreetMap (ODbL).
- `avalanche-regions.json`: warning regions of the European avalanche services (CC0), made by `npm run regions`.
- `snow-stations.json`: SNOTEL stations of the USDA (public domain), made by `npm run regions`.
- `parks/`: official park information, made by `python -m trailsight_pipeline.parks`. Not in Git, for the same reason.
- `darkness/`: how dark the night sky is, made by `python -m trailsight_pipeline.darkness` from the World Atlas of
  Artificial Night Sky Brightness (Falchi and others, 2016, doi:10.5880/GFZ.1.4.2016.001, CC BY-NC 4.0).
- `warning-regions.json`: regions of the European weather warnings (MeteoAlarm, CC BY 4.0), made by `npm run regions`.
- `hazards/`: European warnings and fires seen from space, made by `python -m trailsight_pipeline.hazards`. Not in Git.
