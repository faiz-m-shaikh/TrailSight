# TrailSight

I'm a student and a hiking enthusiast, and whenever I plan a trip I end up going back and forth between the weather forecast, the park's alerts page, a fire map, river levels and a handful of other sites. I thought it would be a fun side project to pull all of that into one map, so I built this.

**[Try it here](https://faiz-m-shaikh.github.io/TrailSight/)**

![Flying along the Angels Landing trail in 3D](docs/images/preview.webp)

You search for a hike and get the forecast from the base to the summit, along with any closures, weather warnings, fires or avalanche danger around it. It also works out how long the hike would take at your pace and when you'd have to leave to be back before dark. It works for many trails all over the world, from famous ones like Half Dome and Everest Base Camp to small local paths.

This is a passion project, and it isn't meant to recommend any hike, place or activity or tell you what you should do. It's there to help you learn about a trail, and how you use that is up to you. I'm not an expert in hiking, weather or safety, so please check the official sources before you head out. There's a longer [disclaimer](#disclaimer) at the bottom.

## A look around

Opening a trail shows its route, elevation profile and a weather rating for each day of the week. If the site knows about a closure or a serious warning, that takes priority over good weather, so a sunny day won't look like a green light when the trail is shut.

![The Angels Landing page with its forecast and route](docs/images/trail.webp)

The tabs go into more detail, with the weather at different heights, what the official services are reporting right now, and the permits, timing and packing list for that hike.

<p>
  <img src="docs/images/phone-forecast.webp" width="32%" alt="Forecast from summit to base on a phone">
  <img src="docs/images/phone-conditions.webp" width="32%" alt="Current conditions on a phone">
  <img src="docs/images/phone-plan.webp" width="32%" alt="Permits and pace on a phone">
</p>

There's also an animated weather map for wind, rain, temperature, snow and aurora.

![Wind moving across the western United States](docs/images/weather.webp)

If you can't decide between hikes you can put up to three next to each other, and if you're planning to stay out after sunset there's a light pollution map that uses the Bortle scale.

<p>
  <img src="docs/images/compare.webp" width="49%" alt="Three hikes compared side by side">
  <img src="docs/images/sky.webp" width="49%" alt="Light pollution map on the Bortle scale">
</p>

You can draw your own route or open a GPX file as well, and it gets the same forecast and conditions as any other trail.

## How it's built

| Area | What I used |
| --- | --- |
| Languages | Python, TypeScript, SQL, GLSL |
| Frontend | React 19, Next.js 16, Tailwind CSS, TanStack Query, Zustand, Zod |
| Maps and graphics | MapLibre GL, WebGL2 shaders, vector tiles, 3D terrain |
| Machine learning | scikit-learn, NumPy, logistic regression, gradient boosted trees |
| Data engineering | Kafka, PostgreSQL with PostGIS, Redis, ETL on NOAA weather model files (GRIB2) |
| Backend | FastAPI, async SQLAlchemy, Alembic, Pydantic, Docker Compose |
| Testing and quality | Vitest, pytest, strict TypeScript, mypy, Ruff, ESLint |
| CI/CD and hosting | GitHub Actions, GitHub Pages |

### Machine learning

Weather apps tend to show a chance of rain without saying how much you can trust it, so I trained a model that corrects it for the US. It learned from about 215,000 past forecasts matched with what weather stations measured, up to six days ahead.

Weather on one day looks a lot like the day before, which makes it easy to leak data between training and testing. To avoid that I held out entire weeks, with a gap around each one, and six whole stations. On weeks and stations it had never seen, the Brier score was 43% better than trusting the forecast as is (0.074 compared with 0.129). The probabilities hold up well too, since it rained 27% of the time when the model said about 24%.

Gradient boosted trees did slightly better, but the gap almost disappeared on places and weeks neither had seen. I went with logistic regression because it's only 17 weights and an intercept, so it runs right in the browser with no model server. The training code is in Python and the site runs it in TypeScript, and both are tested against the same set of expected results so they can't drift apart. The [model card](docs/model-card.md) has the full numbers and limits.

### Frontend and graphics

The weather map turns raw NOAA model output into small images and draws them on the GPU with a custom WebGL2 renderer. Clouds and rain are carried along by the wind between forecast hours instead of just fading from one to the next.

Trails on OpenStreetMap are often split into dozens of small pieces, so the site joins them back into one route by treating them as a graph. Routes you draw snap to real paths using A* search, and the 3D preview works out its camera path ahead of time so a mountain never blocks the trail.

### Data and reliability

The site itself is static, which keeps it free to host. Your browser calls the public weather, park and map services directly, and a GitHub Actions job rebuilds the rest of the data every three hours. If a source goes down, the last good copy stays up.

Since those services are shared, data requests go through a queue that limits how many run at once, caches the answers and backs off when a service is busy. If the main trail server can't answer, trails are read from the map tiles instead.

I also built an event-driven backend, which is in the `backend` folder and runs with Docker Compose. Workers publish weather and aurora updates to Kafka, and a consumer writes them to PostGIS. Kafka can deliver the same message twice, so each event gets an ID based on its content that's saved in the same transaction as the data, and messages that can't be processed go to a dead-letter topic. The [architecture notes](docs/architecture.md) go through the design and the tradeoffs.

There are over 300 automated tests across the three parts, including integration tests for the Kafka and database code.

## Running it yourself

You'll need Python 3.12 or newer and Node.js 22.13 or newer.

```bash
pip install -e "./pipeline[dev]"
cd pipeline
python -m trailsight_pipeline.fields --out ../frontend/public/data/fields
python -m trailsight_pipeline.hazards --out ../frontend/public/data/hazards

cd ../frontend
npm ci
npm run dev
```

The site opens at `http://localhost:3000`. National park info is optional and needs a [free API key](https://www.nps.gov/subjects/developer/get-started.htm), which goes into a `.env` file as `NPS_API_KEY`. Then run this from the `pipeline` folder.

```bash
python -m trailsight_pipeline.parks --out ../frontend/public/data/parks
```

Tests run with `npm test` in `frontend` and `pytest` in `pipeline`. If you want to host your own copy, the steps are in the [deployment guide](docs/deployment.md).

## Where the data comes from

Forecasts come from Open-Meteo and the National Weather Service, trails from OpenStreetMap, and conditions from agencies like the National Park Service, USGS, NASA and the regional avalanche centers. The US has the best coverage by far because so much of its data is public. The [data notes](docs/data-sources.md) show what's available in each region and where the gaps are, and every source is credited on the site itself.

A few of these sources only allow non-commercial use, so the site doesn't have any ads.

## Credits

Pretty much everything on the map was made by someone else, and I'm grateful that they share it. Map data is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and the map tiles are from [OpenFreeMap](https://openfreemap.org) and © [OpenMapTiles](https://openmaptiles.org). Weather data is from [Open-Meteo.com](https://open-meteo.com) and NOAA, aerial images in the US are from USGS, and the light pollution map is based on [Falchi et al. 2016](https://doi.org/10.5880/GFZ.1.4.2016.001) (CC BY-NC 4.0). The rest are listed in the site under "All sources".

Photos on the site come from Wikimedia Commons, and each one shows its author and licence right on it. These are the ones you can see in the screenshots above.

- [Half Dome with Eastern Yosemite Valley (Zuschnitt)](https://commons.wikimedia.org/wiki/File:Half_Dome_with_Eastern_Yosemite_Valley_(Zuschnitt).jpg) by Thomas Wolf, www.foto-tw.de, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0)
- [Khumbutse](https://commons.wikimedia.org/wiki/File:Khumbutse.jpg) by Peellden, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0)
- [2019 Tre Cime](https://commons.wikimedia.org/wiki/File:2019_Tre_Cime.jpg) by Tiia Monto, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0)
- [Angels Landing - Zion Canyon](https://commons.wikimedia.org/wiki/File:Angels_Landing_-_Zion_Canyon.jpg) by Óðinn, [CC BY-SA 2.5 ca](https://creativecommons.org/licenses/by-sa/2.5/ca/deed.en)
- [Lyse Fjord et Preikestolen](https://commons.wikimedia.org/wiki/File:Lyse_Fjord_et_Preikestolen.jpg) by Clementp.fr, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0)
- [Central Crater Tongariro](https://commons.wikimedia.org/wiki/File:Central_Crater_Tongariro.jpg) by Du Hugin Skulblaka, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0)

If you think something is credited wrong or shouldn't be here, please [open an issue](https://github.com/faiz-m-shaikh/TrailSight/issues) and I'll fix it or take it down.

## Disclaimer

I'm a student who's passionate about hiking, and I made TrailSight as a passion project. I'm not a guide, a ranger or a meteorologist, and nothing on it is me recommending a hike, a place or an activity. If a trail shows up on the site, is listed as popular or gets a good rating for the day, that's just information and it doesn't mean you should go or that it's safe. It's there for your own knowledge, and what you do with it is up to you.

Hiking comes with real risks, even on trails that look easy, and conditions can change a lot faster than a website does. Some of what you see here may be out of date, incomplete or wrong, so please don't use it to navigate. Check with the people who manage the trail, bring a real map and proper gear, and turn around if something doesn't feel right. You know best what you're ready for.

The same goes if you download, run or build on anything from here, including the code, the data and the GPX files. You're welcome to try it out, but it's all shared as is and using it is at your own risk. I do my best with it, but I can't promise that everything is right or take responsibility for what comes out of using it. If you share your own version, please keep the credits and let the people using it know about this too.

The full details are in the [Terms of Use](frontend/src/core/terms.ts), which apply to using the site and to downloading anything from here. Visitors are asked to agree to them before the site opens. TrailSight isn't connected to the National Park Service or any of the other sources it uses, and none of them have checked or approved it.
