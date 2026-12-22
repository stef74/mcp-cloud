// Sans réseau : comparaison des modèles, limite pluie-neige et points par massif (fetch simulé).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.TMPDIR = mkdtempSync(join(tmpdir(), "meteo-modeles-")); // cache isolé
delete process.env.OPENMETEO_API_KEY;
const { previsions, iso0, ligneMeteo, POINTS_MASSIFS, MODELES } = await import("../meteo.js");
const { MASSIFS } = await import("../massifs.js");

// Iso 0 °C : interpolation, prolongements, inversion, données manquantes
const Z = { 850: 1450, 800: 1950, 700: 3000, 600: 4200 };
assert.equal(iso0({ 850: 5, 800: 0, 700: -8, 600: -16 }, Z), 1950);
assert.equal(iso0({ 850: -2, 800: -5, 700: -11, 600: -18 }, Z), 1150);
assert.equal(iso0({ 850: 12, 800: 10, 700: 6, 600: 2 }, Z), 4500);
assert.equal(iso0({ 850: -1, 800: 5, 700: -5, 600: -12 }, Z), 2475); // inversion : 0 °C le plus haut
assert.equal(iso0({ 850: 3 }), null);

// Pluie et neige le même jour : les deux sont annoncées
assert.match(ligneMeteo({ t_min: 0, t_max: 2, precip_mm: 20, neige_cm: 3 }), /^neige 3 cm \+ pluie 17 mm/);
assert.match(ligneMeteo({ t_min: 0, t_max: 2, precip_mm: 5, neige_cm: 0 }), /^pluie 5 mm,/);

// Tous les massifs des Alpes et des Pyrénées ont un point
assert.deepEqual(MASSIFS.filter((m) => m.zone !== "corse" && !POINTS_MASSIFS[m.id]), []);

// Réponse Open-Meteo : AROME froid et sec, ICON doux et humide, ECMWF froid ; AROME s'arrête à 10 h le 2e jour
const jours = ["2026-12-23", "2026-12-24"];
const time = jours.flatMap((j) => Array.from({ length: 24 }, (_, h) => `${j}T${String(h).padStart(2, "0")}:00`));
const profils = {
  AROME: { t2: -5, p: 0, v: 20, T: { 850: 0, 800: -3, 700: -9, 600: -16 }, fin: 34 },
  ICON: { t2: 1, p: 2, v: 70, T: { 850: 8, 800: 5, 700: 0, 600: -7 }, fin: 48 },
  ECMWF: { t2: -4, p: 0, v: 30, T: { 850: 1, 800: -2, 700: -8, 600: -15 }, fin: 48 },
};
const hourly = { time };
for (const [m, x] of Object.entries(profils)) {
  const pose = (n, val) => (hourly[`${n}_${MODELES[m]}`] = time.map((_, i) => (i < x.fin ? val : null)));
  pose("temperature_2m", x.t2); pose("precipitation", x.p); pose("cloud_cover", 50);
  pose("wind_speed_10m", 10); pose("wind_gusts_10m", 30); pose("wind_speed_700hPa", x.v);
  for (const l of Object.keys(Z)) { pose(`temperature_${l}hPa`, x.T[l]); pose(`geopotential_height_${l}hPa`, Z[l]); }
}
let appels = [];
globalThis.fetch = async (u) => { appels.push(new URL(u)); return Response.json([{ hourly }, { hourly }]); };
const pts = [{ nom: "Haut", lat: 45.9, lon: 6.45, alt: 2800 }, { nom: "Bas", lat: 42.8, lon: 0.1, alt: 1500 }];
const r = await previsions(pts, jours, { comparer: true });

// Un seul appel pour 2 points x 3 modèles x 2 jours
assert.equal(appels.length, 1);
assert.equal(appels[0].searchParams.get("models"), Object.values(MODELES).join(","));

const [j1, j2] = r.points[0].jours;
assert.equal(j1.modeles.ICON.iso0_m, 3000);
assert.equal(j1.modeles.ICON.pluie_neige_max_m, 2700);
assert.match(j1.modeles.ICON.meteo, /pluie-neige ~2700 m/);
assert.equal(j1.modeles.ICON.neige_cm, 26); // 13 h x 2 mm, au-dessus de la limite
assert.equal(r.points[1].jours[0].modeles.ICON.neige_cm, 0); // en dessous : pluie
assert.equal(j1.synthese.niveau_meteo, "eleve"); // le plus pessimiste
assert.equal(j1.synthese.ecarts.length, 3);

// Journée couverte en partie seulement : modèle écarté, pas un faux temps sec
assert.equal(j2.modeles.AROME.hors_portee, true);
assert.match(j2.modeles.AROME.meteo, /hors portée/);
assert.equal(j2.synthese.modeles, 2);
console.log("ok");
