/** What has to be booked, bought or carried to be let onto a trail. */

import type { OfficialHike, Park } from "./parks.ts";
import type { Permit } from "./trail.ts";

const BOOKING = /\b(permits?|reservations?|lotter(y|ies)|timed.entry|day-use ticket)\b/i;
const OVERNIGHT = /\b(overnight|camp(ing|sites?)?|backcountry)\b/i;
const NOT_NEEDED = /\b(does not|do not|don't|doesn't|no)\b[^.]*\b(permit|reservation)/i;
const NATIONAL_PARK_SERVICE = "National Park Service";

const sentences = (text: string) => text.match(/[^.!?]+[.!?]+/g)?.map((one) => one.trim()) ?? [];

/** What the park says about booking a hike, in its own words. */
function ofHike(hike: OfficialHike, phone: string): Permit | null {
  const told = sentences(`${hike.tips} ${hike.start}`).filter((one) => BOOKING.test(one));
  const text = hike.reservationNote || told.slice(0, 3).join(" ");
  if (!hike.reservation && !text) return null;
  if (!text) {
    return {
      title: "The park lists a reservation for this hike",
      text: `It gives no details. Ask the park${phone ? ` at ${phone}` : ""}.`,
      from: NATIONAL_PARK_SERVICE,
    };
  }
  // Many trails are free by day, and only a night on the way needs a permit.
  const isForNights = OVERNIGHT.test(text);
  const title = !hike.reservation
    ? "What the park says about permits"
    : isForNights || NOT_NEEDED.test(text)
      ? "A permit for some visits, such as staying overnight"
      : "Permit or booking needed";
  return { title, text, from: NATIONAL_PARK_SERVICE };
}

/** Everything to arrange beforehand, the most specific first. */
export function permitsFor(
  park: Park | null,
  hike: OfficialHike | null,
  known: Permit | undefined,
): Permit[] {
  const found: Permit[] = known ? [known] : [];
  const official = hike && ofHike(hike, park?.phone ?? "");
  // Where the hike has been looked up, the park's general words would only repeat it.
  if (official && !known) found.push(official);
  const { rules } = park ?? {};
  if (rules && (rules.timedEntry || rules.timedEntryTitle)) {
    found.push({
      title: rules.timedEntryTitle || "Timed entry to the park",
      text: rules.timedEntry || "Check the dates with the park before you go.",
      from: NATIONAL_PARK_SERVICE,
    });
  }
  if (rules?.parkingFee) {
    found.push({ title: "Parking costs extra", text: rules.parkingFee, from: NATIONAL_PARK_SERVICE }); // prettier-ignore
  }
  return found;
}

/** Whether a hike needs something arranged before anyone sets off. */
export const isRequired = ({ title }: Permit) =>
  /\b(needed|required)\b/i.test(title) && !/\bmay be\b/i.test(title);

export interface Entry {
  cost: number;
  /** "car" or "person", whichever the price is for. */
  per: "car" | "person";
  takesNationalPass: boolean;
}

/** The usual price to get into a park, or null where it lists none. */
export function entryOf(park: Park): Entry | null {
  const fee = park.fees.find(({ title }) => /private vehicle/i.test(title)) ?? park.fees[0];
  const cost = Number(fee?.cost);
  if (!fee || !(cost > 0)) return null;
  return {
    cost,
    per: /vehicle/i.test(fee.title) ? "car" : "person",
    takesNationalPass: park.rules?.takesNationalPass ?? false,
  };
}
