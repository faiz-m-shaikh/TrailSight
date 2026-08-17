/** What visitors agree to before they use the site. */

/** The day the text last changed. A new date asks everyone again. */
export const TERMS_VERSION = "2026-08-17";

export interface Clause {
  title: string;
  text: string;
}

/** A personal word before the points to agree to. */
export const WELCOME =
  "I'm a student who's passionate about hiking, and I built this because planning a hike always meant checking so many different sites. I hope it helps you too! I'm not an expert in hiking, weather or safety though, so please double-check everything here yourself. Here are a few things to know before you jump in.";

/** The short version, shown before the site opens. The formal wording is in TERMS. */
export const SUMMARY: Clause[] = [
  {
    title: "This is a passion project, not a recommendation.",
    text: "TrailSight puts information in one place so you can learn about a hike. A trail being listed, popular or rated well doesn't mean I've checked it, that it's safe or that I'm suggesting you go, so how you use any of this is up to you.",
  },
  {
    title: "Hiking comes with real risks.",
    text: "Even trails that look easy can be dangerous, and people do get lost, seriously hurt or worse. Weather and trail conditions can change quickly, so please be careful out there.",
  },
  {
    title: "Some things here may be wrong or out of date.",
    text: "Maps, routes, GPX files, forecasts, hiking times, packing lists and ratings are shared as they are, and I can't promise they're accurate.",
  },
  {
    title: "Please check before you go.",
    text: "This is for planning and not for finding your way. Check with the rangers or whoever manages the land, and bring a real map, a compass and emergency gear.",
  },
  {
    title: "You know yourself best.",
    text: "Whether a hike suits your fitness, experience and gear is your call.",
  },
  {
    title: "Using or downloading anything here is at your own risk.",
    text: "That goes for the site, the GPX files and the code. I do my best with it, but I can't take responsibility for what happens on a hike or from using any of this. The Terms of Use have the full details.",
  },
];

/** The full text, on a page of its own. */
export const TERMS: { title: string; paragraphs: string[] }[] = [
  {
    title: "Your agreement",
    paragraphs: [
      "These terms are an agreement between you and the person who runs TrailSight. “TrailSight” below means the website, everything on it, and that person. By ticking the box and entering the site, you agree to all of them. If you do not agree, do not use the site.",
      "You must be 18 or older to use the site. If you plan a hike for other people, you are responsible for telling them about the risks described here.",
    ],
  },
  {
    title: "What TrailSight is",
    paragraphs: [
      "TrailSight is a free passion project that provides general information for planning hikes. It is not a guide, a navigation device, an emergency service or professional advice. Do not rely on it to find your way, to decide whether a place is safe, or to get help.",
      "In an emergency, call the local emergency number. TrailSight does not know where you are and nobody watches over your hike.",
    ],
  },
  {
    title: "No recommendation of places or activities",
    paragraphs: [
      "TrailSight is provided for general knowledge only. Nothing on it is a recommendation, endorsement, invitation or instruction to visit a place, follow a trail or take part in an activity. This applies to every hike, route, park, campsite, business and other place that is shown, listed, compared, rated, pictured or described as popular, and to every search result.",
      "Whether and how you use the information is entirely at your own discretion. Any decision to go somewhere or do something is yours alone, and you make it at your own risk.",
    ],
  },
  {
    title: "Who makes it",
    paragraphs: [
      "TrailSight is a personal passion project made by a student, who is not an expert in hiking, navigation, weather, safety, medicine or law. No guide, ranger, meteorologist, rescue service, lawyer or other professional has made, checked or approved it.",
      "Any rating, estimate or tip on the site is general information and not advice. This includes whether a day suits a hike, when to start, how long it takes, which route to follow, what to pack, which permits you need, and where to park, stay or eat. You agree to check each one yourself with an official or qualified source before you act on it.",
    ],
  },
  {
    title: "The risks of hiking",
    paragraphs: [
      "Hiking, trekking, climbing and travelling outdoors carry serious risks that cannot be removed. They include getting lost; falls, steep or loose ground, rockfall and avalanches; rivers and floods; heat, cold, lightning, storms, smoke and wildfire; high altitude; animals, insects and plants; closed, damaged or badly marked trails; hunting, traffic and other people; failing equipment; no phone signal; and rescue that comes late or not at all. Any of them can cause serious injury, permanent disability, death or loss of property.",
    ],
  },
  {
    title: "You accept these risks",
    paragraphs: [
      "You choose freely to take part in outdoor activities. You know about these risks, including ones that are not listed here, and you accept all of them and full responsibility for what happens to you, your property and anyone in your care.",
    ],
  },
  {
    title: "The information is provided as it is",
    paragraphs: [
      "Everything on TrailSight is provided “as is” and “as available”, without warranties of any kind, whether express or implied. This includes any implied warranty of accuracy, merchantability, fitness for a particular purpose and non-infringement.",
      "This applies to maps, trails, routes you draw, GPX files, distances, heights, walking times, difficulty, forecasts, warnings, closures, fires, avalanche danger, permits, land boundaries, parking, packing lists, ratings and every other piece of information. Much of it comes from other organisations or volunteers, or is estimated by a computer. It can be wrong, incomplete, late or missing. Routes that are drawn or joined by a computer have not been checked on the ground for safety, condition or permission to enter. If no warning is shown, that does not mean there is no danger. A good rating does not mean that a hike is safe.",
    ],
  },
  {
    title: "Check before you go",
    paragraphs: [
      "TrailSight does not replace official sources. Before every hike, check the weather, closures, permits, rules and trail conditions with the rangers, the weather service or whoever manages the land. When they or a sign on the way say something different from TrailSight, follow them.",
      "Carry what you need to find your way without this site or a phone, such as a paper map and a compass, and know how to use it. Take emergency gear, enough water, food and clothing. Saved maps and GPX files can be wrong or fail when you need them.",
    ],
  },
  {
    title: "Your fitness and your decisions",
    paragraphs: [
      "You alone are responsible for judging your health, fitness, experience, equipment and preparation, and those of anyone you bring. You alone decide whether to start, go on or turn back. You are also responsible for following the law, respecting private and tribal land, and getting the permits you need.",
    ],
  },
  {
    title: "Release of liability",
    paragraphs: [
      "To the fullest extent the law allows, you release TrailSight from all claims, demands and lawsuits for injury, illness, death, loss or damage of any kind that arise from your use of the site, from information that is wrong or missing, or from your outdoor activities. You also agree not to sue over them. This includes claims based on the negligence of TrailSight. It binds you, your family, your heirs and anyone who acts for you.",
    ],
  },
  {
    title: "Limit of liability",
    paragraphs: [
      "To the fullest extent the law allows, TrailSight is not liable for any direct, indirect, incidental, special or consequential damage, whatever the legal reason, even if it was told that the damage was possible. If TrailSight is found liable all the same, the total is limited to what you paid to use the site, which is nothing.",
    ],
  },
  {
    title: "Claims by others",
    paragraphs: [
      "To the fullest extent the law allows, you agree to defend TrailSight, hold it harmless and pay its losses and reasonable legal fees if someone else makes a claim because of how you used the site, your outdoor activities, or your breach of these terms.",
    ],
  },
  {
    title: "The organisations behind the data",
    paragraphs: [
      "TrailSight is independent. The National Park Service, the weather services, OpenStreetMap and the other sources do not run it, check it or endorse it, and they are not responsible for how TrailSight shows or uses their information.",
    ],
  },
  {
    title: "How these terms apply",
    paragraphs: [
      "Every release, limit and exclusion in these terms applies to the fullest extent the law allows. If any part of them is found to be unenforceable, that part applies as far as it can, and all other parts stay in full force.",
      "These terms are the entire agreement between you and TrailSight about the site. If TrailSight does not enforce a part of them at some point, it can still do so later.",
    ],
  },
  {
    title: "Copies of the code and data",
    paragraphs: [
      "If you download, run, change or build on anything from TrailSight, you do so at your own risk. It is provided as it is, without any warranty or support, and the release and limits above apply to it too. You are responsible for what you make with it.",
      "Maps, photos, data and software made by others belong to the people and organisations named beside them and in the list of sources. They stay under their own licences, which these terms do not replace.",
    ],
  },
  {
    title: "Privacy",
    paragraphs: [
      "TrailSight has no accounts, adverts or tracking. Your settings, saved hikes and agreement to these terms are kept in your own browser and are not sent to TrailSight. Your location is only used if you press the location button.",
      "To show maps, photos and forecasts, your browser contacts the services in the list of sources directly, and GitHub hosts the site. Like any website you visit, they can see your IP address and what is requested, such as the place you look at. Their own privacy policies apply to that.",
    ],
  },
  {
    title: "Mistakes and questions",
    paragraphs: [
      "If you find information that is wrong or dangerous, a wrong credit, or something that should not be here, open an issue in the GitHub repository of TrailSight so that it can be corrected or taken down.",
    ],
  },
  {
    title: "Changes",
    paragraphs: [
      "The site can change or stop at any time. When these terms change, the date at the top changes and you are asked to agree again. Your agreement, with its date and time, is stored in your own browser and is not sent anywhere.",
    ],
  },
];
