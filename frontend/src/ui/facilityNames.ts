import type { Facility } from "@/data/overpass";

export const FACILITY_NAMES: Record<Facility["kind"], string> = {
  trailhead: "Trailhead", parking: "Parking", water: "Drinking water", spring: "Spring",
  toilets: "Toilets", shelter: "Shelter", campsite: "Campsite", picnic: "Picnic area",
  viewpoint: "Viewpoint", peak: "Summit", waterfall: "Waterfall", lake: "Lake", information: "Trail map",
  bridge: "Bridge",
  ford: "Stream crossing without a bridge",
}; // prettier-ignore
