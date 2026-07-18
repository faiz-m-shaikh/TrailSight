/** Decides whether a picture shows the outdoors, from what its author wrote and filed it under. */

import { words } from "./search.ts";

/** Any of these and the picture is about something else, however pretty the place. */
const NOT_SCENERY = new RegExp(
  `\\b(${[
    "people|persons?|m[ae]n|wom[ae]n|girls?|boys?|child(ren)?|kids?|bab(y|ies)|famil(y|ies)|couples?",
    "portraits?|selfies?|faces?|groups?|crowds?|students?|tourists?|visitors?|hikers?|climbers?|runners?",
    "soldiers?|police|president|minister|governor|mayor|actors?|actress(es)?|models?|players?|teams?",
    "weddings?|part(y|ies)|festivals?|concerts?|parades?|protests?|ceremon(y|ies)|conferences?|meetings?|events?",
    "sports?|football|soccer|basketball|marathons?|races?|racing|nud(e|ity)|bikinis?|underwear|tattoos?",
    "restaurants?|caf(e|é)s?|bars?|food|dish(es)?|drinks?|beer|menus?|hotels?|motels?|resorts?|lobb(y|ies)",
    "shops?|stores?|malls?|markets?|offices?|schools?|universit(y|ies)|colleges?|hospitals?|clinics?",
    "museums?|librar(y|ies)|theat(er|re)s?|stadiums?|station|stations|airports?|parking|garages?|interiors?|indoors?|rooms?",
    "buildings?|houses?|apartments?|skyscrapers?|architecture|streets?|avenues?|downtown|traffic|graffiti|billboards?",
    "cars?|automobiles?|bus(es)?|trucks?|motorcycles?|vehicles?|aircraft|airplanes?|helicopters?|railways?|railroads?|locomotives?|trains?|cog",
    "signs?|signage|plaques?|maps?|logos?|diagrams?|charts?|posters?|stamps?|seals?|flags?|coats? of arms|locator|plans?",
    "documents?|books?|newspapers?|paintings?|drawings?|engravings?|sculptures?|statues?|artworks?|screenshots?",
    "graves?|cemeter(y|ies)|funerals?|dead|corpses?|accidents?|crash(es)?|wreck(s|age)?|weapons?|guns?|war|military",
    "flowers?|wildflowers?|blossoms?|petals?|plants?|cultivars?|orchids?|poppy|poppies|lil(y|ies)|succulents?|shrubs?|birds?|insects?|butterfl(y|ies)|lizards?|snakes?|spiders?|flora|fauna|species|specimens?|herbarium|mushrooms?|fungi",
    "dogs?|cats?|livestock|satellite pictures?|radar|microscop\\w+",
    "iss|sts|astronauts?|expedition \\d+|view of earth|remote sensing|orbit",
  ].join("|")})\\b`,
  "i",
);

/** At least one of these has to be there. */
const OUTDOORS =
  /\b(mountains?|mount|mt|peaks?|summits?|trails?|hik(e|es|ing)|footpaths?|paths?|lakes?|rivers?|creeks?|streams?|falls|waterfalls?|canyons?|gorges?|valleys?|glaciers?|ice|snow|forests?|woods|trees?|parks?|beach(es)?|coasts?|cliffs?|rocks?|stones?|hills?|ridges?|pass|deserts?|dunes?|volcano(es)?|craters?|islands?|bays?|fjords?|landscapes?|scenery|nature|natural|views?|panoramas?|vistas?|sunsets?|sunrises?|meadows?|geology|wilderness|reserves?|arch(es)?|mesas?|buttes?|moors?|tundra|savanna|alps?|himalayas?|base camp)\b/i;

const GENERIC = new Set(["trail", "the", "of", "path", "track", "loop"]);

/** Plants and animals are filed under their Latin names, like "Robinia neomexicana (3)". */
const SPECIES = /^[A-Z][a-z]{3,} [a-z]{5,}(us|a|um|is|ii|ensis|oides|ata|atum)\b/;

/**
 * `place` is what the picture was looked up for. Its words are left out of the first test, or the
 * Old Man of Storr would count as a man.
 */
export function isScenery(
  title: string,
  categories: string,
  description: string,
  place = "",
): boolean {
  if (SPECIES.test(title)) return false;
  const named = new Set(words(place));
  const without = (text: string) =>
    words(text.replace(/[|_]/g, " . "))
      .filter((word) => !named.has(word))
      .join(" ");
  if ([title, categories, description].some((text) => NOT_SCENERY.test(without(text))))
    return false;
  // A picture that carries the whole name of the place needs no other sign.
  const said = new Set(words(title));
  if (named.size > 0 && [...named].every((word) => said.has(word) || GENERIC.has(word)))
    return true;
  return OUTDOORS.test(`${title} ${categories}`.replace(/[|_]/g, " "));
}
