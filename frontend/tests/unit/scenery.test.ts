import { expect, it } from "vitest";

import { closureOf } from "@/core/closures";
import type { ParkAlert } from "@/core/parks";
import { isScenery } from "@/core/scenery";

it.each([
  ["Half Dome from Glacier Point", "Half Dome|Yosemite Valley", ""],
  ["Emerald Lake at dusk", "Lakes of Rocky Mountain National Park", ""],
  ["Kala Patthar and Pumori", "Mountains of Nepal", "View from Gorak Shep"],
])("shows %s", (title, categories, description) =>
  expect(isScenery(title, categories, description)).toBe(true),
);

it.each([
  ["Group photo at the summit", "Mountains of Nepal", ""],
  ["IMG 2034", "Portrait photographs of women|Lakes", ""],
  ["Lake party", "Lakes of Texas", ""],
  ["River walk", "Rivers", "A man and his children by the river"],
  ["Main Street", "Streets in Denver", ""],
  ["Grand Canyon Railway locomotive", "Grand Canyon", ""],
  ["Untitled", "Uploaded with Commonist", ""],
])("leaves out %s", (title, categories, description) =>
  expect(isScenery(title, categories, description)).toBe(false),
);

it("does not take a name for a person", () => {
  expect(isScenery("Old Man of Storr", "Rock formations of Skye", "", "Old Man of Storr")).toBe(true); // prettier-ignore
});

const alert = (title: string, text = ""): ParkAlert => ({
  title, text, category: "Park Closure", url: null, updated: "",
}); // prettier-ignore

const LAVA = alert("Road to Lava Point and West Rim Trailhead closed");

it("marks a closed road, but not the trail that starts there", () => {
  expect(closureOf("Lava Point Road", [LAVA], "road")).toBe(LAVA);
  expect(closureOf("West Rim Trail", [LAVA], "trail")).toBeNull();
  expect(closureOf("Lava Point Overlook Trail", [LAVA], "trail")).toBeNull();
  expect(closureOf("Riverside Walk", [LAVA], "trail")).toBeNull();
});

it("marks a trail only when the trail itself is meant", () => {
  expect(closureOf("Watchman Trail", [alert("Watchman Campground closed")], "trail")).toBeNull();
  const weeping = alert("Rockfall", "The area is busy. Weeping Rock Trail is closed until spring.");
  expect(closureOf("Weeping Rock Trail", [weeping], "trail")).toBe(weeping);
  expect(closureOf("Angels Landing Trail", [alert("Angels Landing closed due to ice")], "trail")).not.toBeNull(); // prettier-ignore
});

it.each([
  "Lava Point Road reopened after closure",
  "Lava Point Road may be closed at times",
  "Lava Point Road is closed to vehicles over 20 feet",
])("does not mark a road for “%s”", (title) => {
  expect(closureOf("Lava Point Road", [alert(title)], "road")).toBeNull();
});
