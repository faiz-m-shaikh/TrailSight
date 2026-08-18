"use client";

import { ArrowLeft } from "lucide-react";

import { siteUrl } from "@/data/site";
import { useApp } from "@/state/app";
import { TermsLink } from "./TermsLink";

const SOURCES: [what: string, who: string, terms: string, url: string][] = [
  [
    "Forecast at every height, worldwide",
    "Models of the national weather services, among them NOAA, DWD, Météo-France, ECMWF and Environment Canada, through Open-Meteo.com",
    "CC BY 4.0, non-commercial use",
    "https://open-meteo.com",
  ],
  [
    "Official forecast, warnings and wind, United States",
    "National Weather Service",
    "Public domain",
    "https://www.weather.gov",
  ],
  [
    "Weather warnings, Canada",
    "Environment and Climate Change Canada",
    "Open data with credit",
    "https://weather.gc.ca",
  ],
  [
    "Closures, notices, fees, campgrounds and official hikes",
    "National Park Service, U.S. Department of the Interior",
    "Public domain. TrailSight is not affiliated with the park service",
    "https://www.nps.gov",
  ],
  [
    "Tribal lands",
    "Bureau of Indian Affairs, and Canada Lands Survey System of Natural Resources Canada",
    "Public domain, Open Government Licence",
    "https://www.bia.gov",
  ],
  [
    "Avalanche danger, United States",
    "Regional avalanche centers, through Avalanche.org",
    "Public forecasts, linked",
    "https://avalanche.org",
  ],
  [
    "Avalanche danger, Canada",
    "Avalanche Canada and Parks Canada",
    "Public forecasts, linked",
    "https://avalanche.ca",
  ],
  [
    "Avalanche danger, Europe",
    "European Avalanche Warning Services",
    "Public ratings, regions CC0",
    "https://www.avalanches.org",
  ],
  [
    "Wildfires",
    "National Interagency Fire Center",
    "Public data",
    "https://data-nifc.opendata.arcgis.com",
  ],
  [
    "River levels",
    "U.S. Geological Survey stream gauges",
    "Public domain",
    "https://waterdata.usgs.gov",
  ],
  [
    "Measured snow",
    "SNOTEL stations, U.S. Department of Agriculture",
    "Public domain",
    "https://www.nrcs.usda.gov",
  ],
  [
    "Air quality, United States",
    "EPA AirNow",
    "Public data, preliminary",
    "https://www.airnow.gov",
  ],
  [
    "Air quality elsewhere",
    "Copernicus Atmosphere Monitoring Service, through Open-Meteo.com",
    "CC BY 4.0",
    "https://atmosphere.copernicus.eu",
  ],
  [
    "Trails, facilities, map data",
    "© OpenStreetMap contributors, through the Overpass server of Private.coffee",
    "ODbL",
    "https://www.openstreetmap.org/copyright",
  ],
  [
    "Light pollution",
    "Falchi and others (2016), Supplement to The New World Atlas of Artificial Night Sky Brightness, GFZ Data Services. Described in Science Advances 2, e1600377. Averaged and coloured for this map",
    "CC BY-NC 4.0, non-commercial use",
    "https://doi.org/10.5880/GFZ.1.4.2016.001",
  ],
  ["Map tiles", "OpenFreeMap © OpenMapTiles", "Free with credit", "https://openfreemap.org"],
  ["Weather map and radar", "NOAA GFS and nowCOAST", "Public domain", "https://www.noaa.gov"],
  [
    "Aurora and Kp index",
    "NOAA Space Weather Prediction Center",
    "Public domain",
    "https://www.swpc.noaa.gov",
  ],
  [
    "World map from space",
    "NASA EOSDIS GIBS",
    "Free with credit",
    "https://www.earthdata.nasa.gov/gibs",
  ],
  [
    "Satellite map",
    "Sentinel-2 cloudless 2024 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024)",
    "CC BY-NC-SA 4.0, non-commercial use",
    "https://cloudless.eox.at",
  ],
  [
    "Weather warnings, Europe",
    "EUMETNET MeteoAlarm and the national weather services, copied every few hours",
    "CC BY 4.0",
    "https://meteoalarm.org",
  ],
  [
    "Disaster alerts, worldwide",
    "GDACS, United Nations and European Commission",
    "Free with credit",
    "https://www.gdacs.org",
  ],
  [
    "Fires seen from space, worldwide",
    "NASA FIRMS, VIIRS on NOAA-20",
    "Public domain",
    "https://firms.modaps.eosdis.nasa.gov",
  ],
  [
    "Aerial photographs, United States",
    "USGS The National Map and USDA NAIP",
    "Public domain",
    "https://www.usgs.gov",
  ],
  [
    "Aerial photographs, Switzerland",
    "©swisstopo",
    "Open data with credit",
    "https://www.swisstopo.admin.ch",
  ],
  [
    "Aerial photographs, France",
    "IGN, BD ORTHO",
    "Licence Ouverte 2.0",
    "https://geoservices.ign.fr/bdortho",
  ],
  ["Aerial photographs, Austria", "Data source: basemap.at", "CC BY 4.0", "https://basemap.at"],
  ["Aerial photographs, Spain", "PNOA, CC BY 4.0 scne.es", "CC BY 4.0", "https://pnoa.ign.es"],
  [
    "Elevation",
    "Terrain Tiles: USGS 3DEP, SRTM, GMTED2010, ETOPO1, ArcticDEM, EU-DEM and others",
    "Open data with credit",
    "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
  ],
  ["Descriptions", "Wikipedia", "CC BY-SA 4.0", "https://en.wikipedia.org"],
  [
    "Sun and Moon",
    "Astronomy Engine by Don Cross",
    "MIT",
    "https://github.com/cosinekitty/astronomy",
  ],
  [
    "Place names and how well known they are",
    "GeoNames, Wikidata, and Photon by komoot",
    "CC BY 4.0, CC0, ODbL",
    "https://www.geonames.org",
  ],
  [
    "Symbols and lettering",
    "Maki icons, Lucide, Figtree typeface",
    "CC0, ISC, SIL OFL",
    "https://labs.mapbox.com/maki-icons/",
  ],
];

export function SourcesTab() {
  const setTab = useApp((state) => state.setTab);
  return (
    <article className="space-y-7 px-5 py-6 leading-relaxed">
      <header>
        <button
          type="button"
          onClick={() => setTab("hike")}
          className="bg-wash hover:bg-line mb-4 flex min-h-9 items-center gap-1.5 rounded-full pr-3.5 pl-2.5 text-[14px] font-semibold"
        >
          <ArrowLeft className="size-4" /> Back
        </button>
        <h2 className="text-[28px] leading-[1.1] font-semibold tracking-tight">
          Where this comes from
        </h2>
        <p className="mt-3">
          I&apos;m a student and TrailSight is my passion project. It brings public sources together
          in one place so you can learn about a hike, and it isn&apos;t meant to recommend any place
          or activity. I&apos;m not an expert, so always check for yourself. There are no accounts,
          adverts or tracking, and your saved hikes and settings stay in this browser. The services
          below are asked directly by your browser, so they can see your IP address and the place
          you look at.
        </p>
      </header>
      <ul className="divide-line divide-y">
        {SOURCES.map(([what, who, terms, url]) => (
          <li key={what} className="py-3">
            <strong>{what}</strong>
            <a href={url} target="_blank" rel="noreferrer" className="block text-[15px] underline">
              {who}
            </a>
            <span className="text-soft text-[13px]">{terms}</span>
          </li>
        ))}
      </ul>
      <section>
        <h3 className="text-[19px] font-semibold">Photos and software</h3>
        <p className="mt-2">
          Every photo is credited right where it is shown, with its author and licence. They come
          from Wikimedia Commons, and only ones with an open licence are used. Some are cropped to
          fit, and the link on each leads to the original.
        </p>
        <p className="mt-2">
          The site is built with open source software, whose authors and{" "}
          <a href={siteUrl("licences.txt")} target="_blank" rel="noreferrer" className="underline">
            licences are listed here
          </a>
          . If something is wrong, unsafe or credited incorrectly, please{" "}
          <a
            href="https://github.com/faiz-m-shaikh/TrailSight/issues"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            tell me on GitHub
          </a>{" "}
          and I will fix it or take it down.
        </p>
      </section>
      <section>
        <h3 className="text-[19px] font-semibold">How the advice is made</h3>
        <p className="mt-2">
          The forecast is worked out for the summit, the middle and the base, because a mountain can
          have rain below and a snowstorm on top. In the United States, the official wind of the
          National Weather Service is used wherever it is stronger. A hike is rated on temperature,
          wind, rain, visibility and cloud at the least favourable point of the route. A serious
          hazard caps the rating. In the United States, the chance of rain comes from a model
          checked against a year of readings from 27 weather stations.
        </p>
        <p className="mt-2">
          The state of the ground is estimated from snow depth and rain in the weather model. How
          dark a sky is comes from the published world atlas of light pollution. The Bortle class is
          read from its brightness, with the Moon and twilight added for a given night.
        </p>
      </section>
      <section>
        <h3 className="text-[19px] font-semibold">What it cannot know</h3>
        <p className="mt-2">
          Closures are shown for national parks in the United States, a few hours old at most. Roads
          and trails turn red when a notice names them, even if only a part is closed. Warnings are
          shown for the United States, Canada and most of Europe. Each trail says what is not
          reported for its country. The records of tribal land show reservations and reserves, and
          can be incomplete. The atlas of light pollution describes 2015, so new towns are missing.
          Trail damage and ice are missing everywhere. Walking times are estimates. Plan here, then
          check with whoever manages the land.
        </p>
        <TermsLink className="text-link mt-2 inline-block font-semibold" />
      </section>
    </article>
  );
}
