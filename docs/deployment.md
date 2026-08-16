# Putting it online

The site is a folder of files, so any static host works. GitHub Pages is the easiest one, because the same workflow also keeps the data fresh.

## GitHub Pages (recommended)

1. Push to `main` in a **public** repository.
2. Open **Settings, Pages** and set **Source** to **GitHub Actions**.
3. For park information, add the key under **Settings, Secrets and variables, Actions** as a secret named `NPS_API_KEY`.

`.github/workflows/pages.yml` publishes the site and renews the weather map, park notices, European warnings and fires
every three hours. When a source is down, the last copy stays.

Everything else is asked for by the browser at the moment of a visit, and again while a page stays open: forecasts,
American and Canadian warnings, American wildfires, avalanche danger, rivers, snow and air quality.

GitHub pauses scheduled workflows in public repositories after 60 days without any activity. A push, or pressing
**Enable workflow** under **Actions**, starts them again. Until then the site keeps working and leaves out the copies
that have become too old.

## Cloudflare Pages, Hostinger or any other host

These only serve files, so let GitHub Pages keep the weather map and park alerts fresh and point the other site at it:

```bash
cd frontend
NEXT_PUBLIC_DATA_URL=https://YOUR-NAME.github.io/TrailSight/data npm run build
```

Upload the contents of `frontend/out`. On Cloudflare Pages, use build command `npm run build`, output folder
`out`, root folder `frontend`, and set the same variable. Without it, the weather map stops being shown
once its forecast runs out. Everything else keeps working.

| Variable | When to set it |
| --- | --- |
| `NEXT_PUBLIC_BASE_PATH` | The site lives under a sub-path, such as `/TrailSight`. The Pages workflow sets it |
| `NEXT_PUBLIC_DATA_URL` | The weather map and park information are kept fresh on another host |
| `NEXT_PUBLIC_SITE_URL` | Full address of the site, for the picture next to shared links. The Pages workflow reads it from the repository's Pages settings, so a custom domain is picked up on the next publish. The links themselves always use the address the site is opened from |

The only secret is the optional `NPS_API_KEY`. Never give it a name that starts with `NEXT_PUBLIC_`, because those are
built into the page.

## Being a good guest

The services behind this site are free because people use them considerately.

- `frontend/src/data/courtesy.ts` limits how many requests go to each service at once, spaces them out, and
  stops for a while when a service says it is busy.
- Answers are kept on the visitor's device: trails for a week, articles and searches for a day.
- Trails and nearby places come from the Overpass server of [Private.coffee](https://overpass.private.coffee), a non-profit
  that welcomes any website. It is often busy. Then the OpenFreeMap tiles answer instead, with the same trails and
  places from OpenStreetMap, but no phone numbers or trail ratings, and hotels only within a few kilometres. The main
  Overpass server is not used, because it discourages websites and requires an e-mail address on them.
- Open-Meteo, the satellite map and the light pollution atlas are free for **non-commercial** use only. Do not add advertising or payments while
  using them.

