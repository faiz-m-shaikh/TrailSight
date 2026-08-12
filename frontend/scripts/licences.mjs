// Collects the licence of every package that ends up in the published site, as their authors ask.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { packages } = JSON.parse(await readFile(`${root}package-lock.json`, "utf8"));
const LICENCE_FILE = /^(licen[cs]e|copying|notice)/i;

const texts = [];
for (const [path, { dev, version, license, optional }] of Object.entries(packages).sort()) {
  // Tools for building, and binaries for other systems, are not part of the site.
  if (!path.startsWith("node_modules/") || dev || optional) continue;
  const files = await readdir(root + path).catch(() => []);
  const found = await Promise.all(
    files.filter((file) => LICENCE_FILE.test(file)).map((file) => readFile(`${root}${path}/${file}`, "utf8").catch(() => "")),
  ); // prettier-ignore
  const name = path.replace(/^.*node_modules\//, "");
  texts.push(
    `${name} ${version}\nLicence: ${license ?? "see below"}\n\n${found.join("\n").trim()}`,
  );
}
const rule = `\n\n${"-".repeat(80)}\n\n`;
const intro =
  "TrailSight is built with the open source software below. Thank you to everyone who wrote it.\n\n" +
  "It also uses the Figtree typeface (SIL Open Font License 1.1, https://github.com/erikdkennedy/figtree)\n" +
  "and Maki icons (CC0 1.0, https://github.com/mapbox/maki).";
await writeFile(`${root}public/licences.txt`, `${[intro, ...texts].join(rule)}\n`);
console.log(`${texts.length} licences`);
