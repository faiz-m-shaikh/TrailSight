import { afterEach, expect, it, vi } from "vitest";

import { isUnnamed } from "@/core/place";
import { SATELLITE_CREDIT, imageryCredits, seenFromAbove } from "@/data/imagery";
import { fetchPhotos } from "@/data/wiki";

const picture = (title: string, spot?: [number, number], author = "Ann") => ({
  title: `File:${title}.jpg`,
  ...(spot && { coordinates: [{ lat: spot[0], lon: spot[1] }] }),
  imageinfo: [
    {
      thumburl: `https://upload.wikimedia.org/${title}.jpg`,
      descriptionurl: `https://commons.wikimedia.org/${title}`,
      mime: "image/jpeg",
      width: 2000,
      height: 1300,
      extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: author } },
    },
  ],
});

function serve(named: object[] | null, near: object[] | null) {
  vi.stubGlobal("fetch", async (url: string) => {
    const pages = url.includes("generator=search") ? named : near;
    if (!pages) return new Response("", { status: 404 });
    return Response.json({ query: { pages: Object.fromEntries(pages.map((p, i) => [i, p])) } });
  });
}
afterEach(() => vi.unstubAllGlobals());

const ZION = { latitude: 37.2, longitude: -112.99 };
const titles = async (name: string) => (await fetchPhotos(name, ZION)).map(({ title }) => title);

it("never shows a namesake from somewhere else", async () => {
  serve(
    [picture("The Watchman Crater Lake", [42.94, -122.17]), picture("Watchman unknown")],
    [picture("Watchman Zion", [37.19, -112.98]), picture("Virgin River bend", [37.2, -112.98])],
  );
  const shown = await titles("Watchman Trail");
  expect(shown).toContain("Watchman Zion");
  expect(shown).not.toContain("The Watchman Crater Lake");
  expect(shown).not.toContain("Watchman unknown");
});

it("leaves out plants and repeats", async () => {
  serve([], [
    picture("Robinia neomexicana (1)"),
    picture("Canyon at dusk 1"),
    picture("Canyon at dusk 2"),
  ]); // prettier-ignore
  expect(await titles("Watchman Trail")).toEqual(["Canyon at dusk 1"]);
});

it("reports a failure instead of claiming that there are no photos", async () => {
  serve(null, null);
  await expect(fetchPhotos("Watchman Trail", ZION)).rejects.toThrow("Wikimedia Commons");
});

it("does not search by name for a spot without one", () => {
  const at = (name: string) => isUnnamed({ name });
  expect(["My location", "This spot", "39.7392° N, 104.9903° W"].every((name) => at(name))).toBe(true); // prettier-ignore
  expect(at("Denver")).toBe(false);
  expect(at("Gorak Shep")).toBe(false);
});

it("leaves out a photo whose author is not known, because it could not be credited", async () => {
  serve([], [picture("Canyon at dawn", undefined, ""), picture("Canyon at noon")]);
  expect(await titles("Watchman Trail")).toEqual(["Canyon at noon"]);
});

it("credits a photo the way its author asks", async () => {
  const photo = picture("Canyon at noon");
  Object.assign(photo.imageinfo[0].extmetadata, { Attribution: { value: "Ann Lee, example.org" } });
  serve([], [photo]);
  expect((await fetchPhotos(null, ZION))[0].author).toBe("Ann Lee, example.org");
});

it("names whose pictures the satellite map shows", () => {
  expect(imageryCredits(ZION, 14)[0]).toBe("USGS");
  expect(imageryCredits(ZION, 5)).toEqual([SATELLITE_CREDIT]);
  expect(seenFromAbove({ latitude: 28, longitude: 86.8 }).author).toContain("EOX");
});
