/** Wikipedia and Wikimedia Commons: what is worth seeing, how well known, and photos. */

import { z } from "zod";

import { distance, toPosition, type Coordinates } from "@/core/geo";
import { isScenery } from "@/core/scenery";
import { words } from "@/core/search";
import type { Picture } from "@/core/trail";
import { SourceError, getJson } from "./http";
import { seenFromAbove } from "./imagery";
import { hasNamesake } from "./places";

const WIKIPEDIA = "https://en.wikipedia.org/w/api.php";
const COMMONS = "https://commons.wikimedia.org/w/api.php";
const DAY_MS = 86_400_000;
const VIEW_DAYS = 30;

export interface Article extends Coordinates {
  title: string;
  description: string;
  summary: string;
  url: string;
  /** Page views in the last month: a good measure of how well known something is. */
  views: number;
  /** File name of its main picture, whose author and licence are looked up before it is shown. */
  image: string | null;
}

const pageSchema = z.object({
  title: z.string(),
  index: z.number().default(0),
  description: z.string().default(""),
  extract: z.string().default(""),
  coordinates: z.array(z.object({ lat: z.number(), lon: z.number() })).optional(),
  pageviews: z.record(z.string(), z.number().nullable()).optional(),
  pageimage: z.string().optional(),
});
const pagesSchema = z.object({
  query: z
    .object({
      pages: z.record(z.string(), pageSchema).default({}),
      searchinfo: z.object({ suggestion: z.string().optional() }).optional(),
    })
    .optional(),
});

const ARTICLE_FIELDS = {
  prop: "coordinates|pageviews|description|pageimages|extracts",
  pvipdays: String(VIEW_DAYS),
  colimit: "max",
  piprop: "name",
  pilicense: "free",
  pilimit: "max",
  exintro: "1",
  explaintext: "1",
  exsentences: "2",
  exlimit: "20",
};

async function ask<T>(
  api: string,
  schema: z.ZodType<T>,
  parameters: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const query = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    ...parameters,
  });
  const options = { source: "Wikipedia", signal, keepMs: DAY_MS };
  return getJson(`${api}?${query}`, schema, options);
}

const toArticles = (pages: z.infer<typeof pageSchema>[]): Article[] =>
  pages.flatMap((page) => {
    const at = page.coordinates?.[0];
    if (!at) return [];
    return [
      {
        title: page.title,
        description: page.description,
        // Pronunciations lose their symbols in plain text: "Tahoma ( tə-HOH-mə)".
        summary: page.extract?.replace(/ \( [^)]*\)/g, ""),
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replaceAll(" ", "_"))}`,
        views: Object.values(page.pageviews ?? {}).reduce<number>((sum, v) => sum + (v ?? 0), 0),
        image: page.pageimage ?? null,
        latitude: at.lat,
        longitude: at.lon,
      },
    ];
  });

/** Articles about real places that match a search, with Wikipedia's own spelling correction. */
export async function searchArticles(text: string, signal?: AbortSignal): Promise<Article[]> {
  const search = (wanted: string) =>
    ask(WIKIPEDIA, pagesSchema, {
      ...ARTICLE_FIELDS, generator: "search", gsrsearch: wanted, gsrlimit: "10",
      gsrinfo: "suggestion",
    }, signal); // prettier-ignore
  let { query } = await search(text);
  if (Object.keys(query?.pages ?? {}).length === 0) {
    const spelling = await ask(WIKIPEDIA, pagesSchema, {
      list: "search", srsearch: text, srinfo: "suggestion", srlimit: "1",
    }, signal); // prettier-ignore
    const suggestion = spelling.query?.searchinfo?.suggestion;
    if (suggestion) ({ query } = await search(suggestion));
  }
  return toArticles(Object.values(query?.pages ?? {}).sort((a, b) => a.index - b.index));
}

/** Not worth pointing out to a hiker, even when an article exists. */
const NOT_A_SIGHT =
  /\b(school|company|county|highway|election|person|crash|accident|station|town|city|village|unincorporated|census|hospital|census-designated|district|road|airport|radio|building code|championships?|tournament|season|battle|murder|disaster|event|\d{4}s?)\b/i;

/** Known sights around a point, most visited article first. */
export async function fetchSights(at: Coordinates, signal?: AbortSignal): Promise<Article[]> {
  const { query } = await ask(WIKIPEDIA, pagesSchema, {
    ...ARTICLE_FIELDS, generator: "geosearch", ggsradius: "10000", ggslimit: "50",
    ggscoord: `${at.latitude.toFixed(3)}|${at.longitude.toFixed(3)}`,
  }, signal); // prettier-ignore
  return toArticles(Object.values(query?.pages ?? {}))
    .filter(({ description, title }) => !NOT_A_SIGHT.test(`${description} ${title}`))
    .sort((a, b) => b.views - a.views);
}

export interface Photo extends Picture {
  /** Taken a few kilometres away, for want of a closer one. */
  isNearby?: boolean;
  /** An aerial or satellite image, for want of any photo. */
  isAbove?: boolean;
}

const value = z.object({ value: z.coerce.string() }).optional();
const photosSchema = z.object({
  // "Too busy" comes with HTTP 200 and would otherwise read as "no pictures".
  error: z.never().optional(),
  query: z
    .object({
      pages: z.record(
        z.string(),
        z.object({
          title: z.string(),
          index: z.number().default(0),
          coordinates: z.array(z.object({ lat: z.number(), lon: z.number() })).optional(),
          imageinfo: z
            .array(
              z.object({
                thumburl: z.string().optional(),
                descriptionurl: z.string(),
                mime: z.string(),
                width: z.number(),
                height: z.number(),
                extmetadata: z.object({
                  Artist: value,
                  Attribution: value,
                  LicenseShortName: value,
                  LicenseUrl: value,
                  Categories: value,
                  ImageDescription: value,
                }),
              }),
            )
            .default([]),
        }),
      ),
    })
    .optional(),
});
type CommonsPage = NonNullable<z.infer<typeof photosSchema>["query"]>["pages"][string];

/** Only licences that allow reuse with credit. */
const OPEN_LICENCE = /^(CC0|CC BY(-SA)? \d|Public domain|PD)/i;
const MAX_PHOTOS = 10;
/** With fewer than this, the search goes on farther away. */
const ENOUGH_PHOTOS = 3;
const SAME_PLACE_M = 25_000;
const COMMON_IN_NAMES = new Set(
  "trail trails loop path mount mountain peak lake falls canyon creek river ridge point park national state forest upper lower north south east west summit rock valley".split(
    " ",
  ),
);

/** How large a picture is asked for: in a list of results, or across the panel. */
const [ROW_PX, PANEL_PX] = [330, 800];

/** What Commons has for a question, or null when it does not answer. */
const askCommons = (
  parameters: Record<string, string>,
  signal?: AbortSignal,
  width = PANEL_PX,
): Promise<CommonsPage[] | null> =>
  ask(COMMONS, photosSchema, {
    prop: "imageinfo|coordinates", colimit: "50", iiprop: "url|mime|size|extmetadata",
    iiurlwidth: String(width),
    iiextmetadatafilter: "Artist|Attribution|LicenseShortName|LicenseUrl|Categories|ImageDescription",
    ...parameters,
  }, signal)
    .then(({ query }) => Object.values(query?.pages ?? {}).sort((a, b) => a.index - b.index))
    .catch((): null => null); // prettier-ignore

const calledLike = (name: string, limit: number, near?: Coordinates) => ({
  generator: "search",
  gsrnamespace: "6",
  gsrlimit: String(limit),
  gsrsearch: `${name} filetype:bitmap${near ? ` nearcoord:${SAME_PLACE_M / 1000}km,${near.latitude.toFixed(3)},${near.longitude.toFixed(3)}` : ""}`,
});
const takenAround = ({ latitude, longitude }: Coordinates, reach: number, limit: number) => ({
  generator: "geosearch",
  ggsnamespace: "6",
  ggsradius: String(reach),
  ggslimit: String(limit),
  ggscoord: `${latitude.toFixed(4)}|${longitude.toFixed(4)}`,
});
/** Close enough to show what a hike looks like, and the farthest that Commons looks. */
const [CLOSE_REACH_M, WIDE_REACH_M] = [2500, 10_000];

/** One small picture for a search result: of its article, from close by, of its name or from above. */
export async function fetchRowPhoto(
  { name, image, ...at }: Coordinates & { name: string; image: string | null },
  signal?: AbortSignal,
): Promise<Photo> {
  const wanted = words(name).filter((word) => word.length > 3);
  const best = async (parameters: Record<string, string>) => {
    const pages = (await askCommons(parameters, signal, ROW_PX)) ?? [];
    const photos = pages.flatMap((page) => toPhoto(page, name) ?? []);
    const isNamed = ({ title }: Photo) => wanted.every((word) => words(title).includes(word));
    return photos.find(isNamed) ?? photos[0];
  };
  return (
    (image && (await best({ titles: `File:${image}` }))) ||
    (await best(takenAround(at, CLOSE_REACH_M, 20))) ||
    (await best(calledLike(name, 10, at))) || { ...seenFromAbove(at, "row"), isAbove: true }
  );
}

/** Photos of a place: those named after it first, then others taken close by. */
export async function fetchPhotos(
  name: string | null,
  at: Coordinates,
  signal?: AbortSignal,
): Promise<Photo[]> {
  const [local, anywhere, nearby] = await Promise.all([
    name ? askCommons(calledLike(name, 20, at), signal) : [],
    name ? askCommons(calledLike(name, 20), signal) : [],
    askCommons(takenAround(at, CLOSE_REACH_M, 30), signal),
  ]);
  const byName = local || anywhere ? [...(local ?? []), ...(anywhere ?? [])] : null;
  // An empty answer is kept for the whole visit, so a failure must not look like one.
  if (!nearby && !byName?.length) throw new SourceError("Wikimedia Commons", "is not responding.");
  const [named, near] = [byName ?? [], nearby ?? []];
  const wanted = words(name ?? "").filter((word) => word.length > 3);
  const isNamed = ({ title }: CommonsPage) => {
    const inTitle = words(title);
    return wanted.length > 0 && wanted.every((word) => inTitle.includes(word));
  };
  // Many places share a name, so a picture has to be from here, or the name has to be the only one.
  const distinct = wanted.filter((word) => !COMMON_IN_NAMES.has(word));
  const isUnique =
    distinct.length > 0 && !(await hasNamesake(distinct, at).catch(() => distinct.length < 2));
  const isFromHere = ({ coordinates }: CommonsPage) => {
    const [spot] = coordinates ?? [];
    return spot ? distance([spot.lon, spot.lat], toPosition(at)) < SAME_PLACE_M : isUnique;
  };
  const about = [
    ...near.filter(isNamed),
    ...named.filter((page) => isNamed(page) && isFromHere(page)),
  ];
  // Unsplash uploads carry the position of a whole city or park, which says nothing about a spot.
  const beside = name ? near : near.filter(({ title }) => !/unsplash/i.test(title));
  const photos = [...about, ...beside].flatMap((page) => toPhoto(page, name ?? "") ?? []);
  const shown = withoutSeries(photos);
  if (shown.length >= ENOUGH_PHOTOS) return shown.slice(0, MAX_PHOTOS);
  const wide = await askCommons(takenAround(at, WIDE_REACH_M, 50), signal);
  const farther = (wide ?? [])
    .flatMap((page) => toPhoto(page, name ?? "") ?? [])
    .map((photo) => ({ ...photo, isNearby: true }));
  // The place itself from above says more than a photo of somewhere else.
  const start = shown.length > 0 ? shown : [{ ...seenFromAbove(at), isAbove: true }];
  return withoutSeries([...start, ...farther]).slice(0, MAX_PHOTOS);
}

/** Photographers upload whole series, of which one picture says enough. */
function withoutSeries(photos: Photo[]): Photo[] {
  const series = new Map<string, Photo>();
  for (const photo of photos) {
    const key = photo.title
      .replace(/[\d().,_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!series.has(key)) series.set(key, photo);
  }
  return [...series.values()];
}

function toPhoto({ title, imageinfo: [image] }: CommonsPage, place: string): Photo | null {
  if (!image?.thumburl || image.mime !== "image/jpeg") return null;
  const { Artist, Attribution, LicenseShortName, LicenseUrl, Categories, ImageDescription } =
    image.extmetadata;
  const licence = LicenseShortName?.value ?? "";
  const name = title.replace(/^File:|\.\w+$/g, "").replaceAll("_", " ");
  // Very tall or tiny pictures do not work as a view of a place.
  const usable = image.width >= 900 && image.width / image.height > 0.7;
  const described = plainText(ImageDescription?.value ?? "", 240);
  if (!OPEN_LICENCE.test(licence) || !usable) return null;
  if (!isScenery(name, Categories?.value ?? "", described, place)) return null;
  // Some authors say how they want to be named.
  const author = plainText(Attribution?.value || Artist?.value || "", 90);
  // These licences ask for the author, so a picture without one cannot be credited properly.
  if (!author && /^CC BY/i.test(licence)) return null;
  return {
    title: name,
    thumbnail: image.thumburl,
    page: image.descriptionurl,
    author: author || "Unknown author",
    licence,
    licenceUrl: LicenseUrl?.value ?? null,
  };
}

/** Names and descriptions arrive as HTML. Only their text is kept. */
function plainText(html: string, longest = 60): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return (body.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, longest);
}
