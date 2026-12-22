// Sans réseau : un modèle exact doit finir en tête, un modèle faux dehors, et les pièges doivent être écartés.
import assert from "node:assert/strict";
import { cible, classer, formatFiabilite, stationsMassif } from "../fiabilite.js";

const stations = { a: { nom: "A", lat: 45.9, lon: 6.45, alt: 1500 }, b: { nom: "B", lat: 45.95, lon: 6.5, alt: 2000 }, c: { nom: "C", lat: 45.85, lon: 6.4, alt: 1200 }, loin: { nom: "Loin", lat: 43, lon: 1, alt: 1500 } };
assert.deepEqual(stationsMassif(2, stations).sort(), ["a", "b", "c"]);
assert.equal(cible("2026-12-31", 1), "2027-01-01");

let g = 1;
const alea = () => ((g = (g * 16807) % 2147483647) / 2147483647 - 0.5);
const prev = {}, obs = {};
for (let i = 0; i < 60; i++) {
  const j = cible("2026-10-01", i);
  const vrai = Object.fromEntries(["a", "b", "c"].map((s) => [s, [alea() * 10, alea() * 10, alea() * 10, Math.max(0, alea() * 30), 40 + alea() * 40]]));
  const faux = (e) => Object.fromEntries(Object.entries(vrai).map(([s, v]) => [s, [v.map((x) => x + alea() * e), v.map((x) => x + alea() * e)]]));
  for (const h of [1, 3]) obs[cible(j, h)] ??= {};
  Object.assign((obs[cible(j, 1)] = {}), vrai);
  prev[j] = { ...Object.fromEntries(["ecmwf", "arpege", "ukmo", "gfs", "gem", "cma"].map((m) => [m, faux(10)])), arome: faux(2), jma: faux(40) };
  if (i > 40) prev[j].claef = faux(1); // trop récent pour être classé
}
const c = classer(prev, obs, stations);
const l = c.horizons[1].massifs[2].classement;
assert.equal(l[0].modele, "arome");
assert.ok(l[0].note < 0.5 && l[0].tete);
assert.equal(l.at(-1).modele, "jma");
assert.equal(l.at(-1).tete, false);
assert.ok(!l.find((r) => r.modele === "claef"));
assert.match(formatFiabilite(c, { massif: "Aravis" }), /\*\*AROME\*\*/);
assert.match(formatFiabilite(c), /Aravis/);
assert.throws(() => formatFiabilite(c, { massif: "Atlantide" }), /inconnu/);

// Pluviomètre bouché : 0 mm mesuré quand tous prévoient beaucoup, le jour ne compte pas pour les précipitations
for (const j in prev) for (const m in prev[j]) for (const s in prev[j][m]) prev[j][m][s][0][3] = 30;
for (const j in obs) for (const s in obs[j]) obs[j][s][3] = 0;
assert.deepEqual(classer(prev, obs, stations).horizons[1].massifs[2].classement, []);
console.log("fiabilite : OK");
