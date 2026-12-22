// Sans réseau : grilles, choix de cellule, pas de temps, consensus. --direct : compare modeles.js à l'API Open-Meteo.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.TMPDIR = mkdtempSync(join(tmpdir(), "modeles-")); // cache isolé
const { lireGrille, cellules, choisirCellule, auxHeures, lireModele } = await import("../modeles.js");
const { consensus } = await import("../meteo.js");

// Grille régulière (AIFS 0,25°)
const reg = lireGrille('GEOGCRS["WGS 84", USAGE[SCOPE["grid"], BBOX[-90.0,-180.0,90.0,179.75]]]');
assert.deepEqual(cellules(reg, 721, 1440, 46.1, 6.45)[0].slice(0, 2), [544, 746]); // 46,0 N 6,5 E
assert.equal(cellules(reg, 721, 1440, 46.1, 6.45).length, 9);

// Grille tournée (ICON-CH1) : 47 N 10 E est l'origine du repère tourné ; les Pyrénées sont hors domaine
const rot = lireGrille('GEOGCRS["Rotated Lat/Lon", PARAMETER["o_lon_p",0], PARAMETER["o_lat_p",-43.0], PARAMETER["lon_0",190.0], USAGE[BBOX[42.57854,1.2333984,49.786846,16.846222]]]');
const [x0, y0] = rot.proj(47, 10);
assert.ok(Math.abs(x0) < 1e-9 && Math.abs(y0) < 1e-9);
assert.deepEqual(cellules(rot, 705, 1089, 42.0, 0.0), []);

// Lambert (ALADIN) : origine en (0, 0), et le coin sud-ouest retombe sur la cellule (0, 0)
const lcc = lireGrille('PROJCRS["Lambert Conic Conformal", PARAMETER["Latitude of 1st standard parallel",46.244], PARAMETER["Latitude of 2nd standard parallel",46.244], PARAMETER["Latitude of false origin",46.244], PARAMETER["Longitude of false origin",17.0], USAGE[BBOX[38.598984,1.3339996,56.153156,34.322952]]]');
assert.ok(lcc.proj(46.244, 17).every((v) => Math.abs(v) < 1e-3));
assert.deepEqual(cellules(lcc, 800, 1000, 38.598984, 1.3339996)[0].slice(0, 2), [0, 0]);

// Grille gaussienne ECMWF O1280 : cellule vérifiée avec l'API (46,9947 N 10,9578 E)
const o = cellules(lireGrille("Reduced Gaussian Grid"), 1, 6599680, 47, 11);
assert.equal(o[0][1], 757715);
assert.ok(o[0][2] < 6 && o.every((c) => c[1] >= 0 && c[1] < 6599680));

// Relief : la plus proche à 100 m près, sinon une voisine qui le mérite ; jamais la mer
const c3 = [[0, 0, 1], [0, 1, 2], [0, 2, 20]];
assert.equal(choisirCellule(c3, [1950, 2000, 2000], 2000).alt, 1950);
assert.equal(choisirCellule(c3, [1200, 1900, 2000], 2000).alt, 1900); // 20 km d'écart coûtent 600 m
assert.equal(choisirCellule(c3, [-999, 1500, NaN], 1600).alt, 1500);
assert.equal(choisirCellule([], [], 2000), null);

// Pas de 6 h vers l'heure : cumul réparti, valeur interpolée, trou conservé
const H6 = 21600, h = [1, 3, 6, 7].map((x) => x * 3600);
assert.deepEqual(auxHeures(new Map([[0, 0], [H6, 12]]), H6, h, true), [2, 2, 2, null]);
assert.deepEqual(auxHeures(new Map([[0, 0], [H6, 12], [2 * H6, NaN]]), H6, h, false), [2, 6, 12, null]);

// Consensus : médiane, étendue, et un modèle isolé ne fait pas le niveau
const j = (neige, vent) => ({ t_min: -5, t_max: 0, nuages_pct: 50, precip_mm: neige, neige_cm: neige, vent_crete_kmh: vent, rafales_kmh: null, iso0_m: 1500, pluie_neige_min_m: 1200, pluie_neige_max_m: 1200 });
const c = consensus({ a: j(2, 20), b: j(8, null), c: j(30, 30) });
assert.equal(c.mediane.neige_cm, 8);
assert.deepEqual(c.etendue.neige_cm, [2, 30]);
assert.deepEqual([c.modeles, c.neige_5cm, c.niveau_eleve, c.niveau_meteo], [3, 2, 1, "moyen"]);
assert.equal(consensus({}).modeles, 0);
console.log("ok");

if (process.argv.includes("--direct")) {
  // NODE_USE_ENV_PROXY=1 node test/modeles.mjs --direct (dans le cloud)
  const p = { lat: 47, lon: 12, alt: 1161 }; // demain 12 h UTC
  const t = (Math.floor(Date.now() / 864e5) + 1) * 86400 + 12 * 3600, date = new Date(t * 1000).toISOString().slice(0, 10);
  const API = { arome: "arome_france_hd", icon_2i: "italia_meteo_arpae_icon_2i", icon_d2: "icon_d2", aladin: "chmi_aladin_central_europe_2km", ukmo: "ukmo_global_deterministic_10km", gfs: "gfs_global" };
  let bons = 0, compares = 0;
  for (const [id, m] of Object.entries(API)) {
    const [{ points: [s] }, a] = await Promise.all([
      lireModele(id, [p], [t]),
      fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&elevation=${p.alt}&hourly=temperature_2m,wind_gusts_10m&models=${m}&start_date=${date}&end_date=${date}`).then((r) => r.json()),
    ]);
    const [ts, ta] = [s.temperature_2m[0], a.hourly?.temperature_2m[12]];
    console.log(id, "fichier", ts?.toFixed(1), "API", ta ?? a.reason);
    if (ta != null) compares++;
    if (ts != null && ta != null && Math.abs(ts - ta) < 0.3) bons++;
  }
  if (!compares) console.log("comparaison non faite : l'API refuse (quota)");
  else {
    assert.ok(bons >= compares - 1, `${bons} modèles concordants sur ${compares}`);
    console.log("ok direct");
  }
}
