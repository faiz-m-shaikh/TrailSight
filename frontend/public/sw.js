/**
 * Lets the site open without a signal. Site files are kept as they are used, and saved trail maps
 * (see src/data/offline.ts) are served from the device.
 */

const SHELL = "trailsight-shell-1";
const OFFLINE_HOSTS = ["tiles.openfreemap.org", "s3.amazonaws.com"];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    // The weather map changes every few hours and is large, so it is never kept.
    if (url.pathname.includes("/data/fields/")) return;
    const isVersioned = url.pathname.includes("/_next/static/");
    event.respondWith(isVersioned ? keptFirst(request) : newestFirst(request));
  } else if (OFFLINE_HOSTS.includes(url.host)) {
    event.respondWith(caches.match(request.url).then((saved) => saved ?? fetch(request)));
  }
});

async function keptFirst(request) {
  return (await caches.match(request)) ?? keep(request, await fetch(request));
}

async function newestFirst(request) {
  try {
    // Asks the server even when the browser has a copy, so an update shows on the next visit.
    return await keep(request, await fetch(request, { cache: "no-cache" }));
  } catch (error) {
    const saved = await caches.match(request, { ignoreSearch: true });
    if (saved) return saved;
    throw error;
  }
}

async function keep(request, response) {
  if (response.ok) await (await caches.open(SHELL)).put(request, response.clone());
  return response;
}
