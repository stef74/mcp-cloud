// Lecture des pages Skipass (extraits fictifs de même structure) ; --direct interroge le vrai site via le MCP.
import assert from "node:assert/strict";
import { dateISO, lireListe, lireZone, texte } from "../bulletins.js";

const le = new Date("2026-12-22T09:00:00Z");
assert.equal(dateISO("21 déc.", le), "2026-12-21");
assert.equal(dateISO("17 févr. 25", le), "2025-02-17");
assert.equal(dateISO("30 déc.", new Date("2027-01-02T09:00:00Z")), "2026-12-30");
assert.equal(dateISO("hier", le), null);
assert.equal(texte("M&eacute;t&eacute;o &amp; <b>Pyr&#233;n&#xe9;es</b>&nbsp;!"), "Météo & Pyrénées !");

const carte = (h, t, i, d) => `<a  href="/news/${h}.html" title="x" class="teaser-item teaser-article" id="t"><span class="teaser-info">
  <span class="teaser-title" >${t}</span> <span class="teaser-intro" >${i}</span> <span class="teaser-dateline"> ${d} </span></span></a>`;
assert.deepEqual(lireListe(carte("a", "M&eacute;t&eacute;o A", "Neige", "21 déc.") + carte("b", "B", "", "3 déc."), le), [
  { titre: "Météo A", date: "2026-12-21", resume: "Neige", lien: "https://www.skipass.com/news/a.html" },
  { titre: "B", date: "2026-12-03", resume: "", lien: "https://www.skipass.com/news/b.html" },
]);
const zone = lireZone(`<h3 style=""><a href="/news/a.html">Bulletin météo Jura</a></h3><div class="hidden-phone"> ${"mot ".repeat(200)}</div><a>lire le bulletin complet</a>`);
assert.equal(zone.titre, "Bulletin météo Jura");
assert.ok(zone.extrait.length <= 251 && zone.extrait.endsWith("…"));
assert.equal(lireZone("<html></html>"), null);
console.log("lecture : ok");

if (process.argv.includes("--direct")) {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const c = new Client({ name: "t", version: "0" });
  await c.connect(new StdioClientTransport({ command: "node", args: ["server.js"], env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }));
  for (const a of [{}, {}, { zone: "alpes-sud", max: 1 }, { zone: "pyrenees-ouest", max: 1 }, { zone: "pyrenees-est", max: 1 }, { zone: "jura", max: 1 }, { zone: "vosges", max: 1 }]) {
    const t = Date.now();
    const r = await c.callTool({ name: "meteo_bulletins_texte", arguments: a });
    console.log(`\n--- ${JSON.stringify(a)} ${Date.now() - t} ms${r.isError ? " ERREUR" : ""}\n${r.content[0].text}`);
  }
  await c.close();
}
