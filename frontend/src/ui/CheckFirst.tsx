import { Note } from "./parts";

const WHAT = {
  site: "A passion project by a student, not an expert. Nothing here is a recommendation, and you use it at your own risk.",
  forecast: "Forecasts and advice are estimates. Check the official weather service before you go.",
  conditions:
    "Fallen trees, washed-out paths and today's ice are not reported anywhere. Check with whoever manages the land.",
  route: "Routes and distances can be wrong. Check an official map and follow the signs.",
  plan: "Times, permits and packing are suggestions. Check them with whoever manages the land.",
  nearby: "Places can be closed. Check before you rely on them.",
  compare: "These are estimates. Check each trail with whoever manages the land.",
};

/** Pages that show the weather. Its licence asks for a link beside it. */
const WITH_WEATHER = new Set<keyof typeof WHAT>(["site", "forecast", "plan", "compare"]);

/** One quiet line at the end of a page: what to check its advice against. */
export const CheckFirst = ({ about }: { about: keyof typeof WHAT }) => (
  <Note>
    {WHAT[about]}
    {WITH_WEATHER.has(about) && (
      <>
        {" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">
          Weather data by Open-Meteo.com
        </a>
      </>
    )}
  </Note>
);
