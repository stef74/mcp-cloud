// Sans réseau : fenêtre de 24 h, seuils, non-répétition.
import assert from "node:assert/strict";
import { resumeModele, avis, trier, instantParis, plusJours } from "../poudreuse.js";

assert.equal(instantParis("2026-12-23", 10), Date.parse("2026-12-23T09:00Z") / 1000);
assert.equal(instantParis("2026-07-01", 10), Date.parse("2026-07-01T08:00Z") / 1000);
assert.equal(plusJours("2026-12-31", 1), "2027-01-01");

// Fenêtre : 1 mm/h pendant 48 h, seules les 24 h avant 10 h comptent, nuit comprise
const fin = instantParis("2026-12-24", 10);
const heures = Array.from({ length: 51 }, (_, i) => fin - 48 * 3600 + i * 3600);
const H = (t850, extra) => ({ precipitation: heures.map(() => 1), temperature_2m: heures.map(() => -5), wind_speed_700hPa: heures.map(() => 20), temperature_850hPa: heures.map(() => t850), temperature_700hPa: heures.map(() => t850 - 10), ...extra });
assert.deepEqual(resumeModele(H(-3), heures, 2300, "2026-12-24"), { neige_cm: 24, pluie_mm: 0, vent_kmh: 20 });
assert.equal(resumeModele(H(9), heures, 2300, "2026-12-24").pluie_mm, 24); // iso 0 °C vers 2850 m
assert.equal(resumeModele(H(-3), heures.slice(0, 40), 2300, "2026-12-24"), null); // cumul tronqué
assert.equal(resumeModele(H(-3), heures, 2300, "2026-12-26"), null);
assert.equal(resumeModele(H(-3, { wind_speed_700hPa: undefined }), heures, 2300, "2026-12-24").vent_kmh, null);

const r = (n, neige_cm, vent_kmh = 20, pluie_mm = 0) => Array(n).fill({ neige_cm, vent_kmh, pluie_mm });
assert.equal(avis(r(6, 25)).statut, "poudreuse");
assert.equal(avis([...r(5, 25), ...r(4, 5)]).statut, "non"); // 5 sur 9 : pas assez d'accord
assert.equal(avis(r(6, 25, 45)).statut, "vent");
assert.equal(avis(r(6, 25, 20, 5)).statut, "pluie");
assert.equal(avis([...r(4, 25), null, null]).statut, "indetermine");
assert.equal(avis(r(6, 25, null)).statut, "indetermine"); // sans vent, pas d'alerte

// Suite de passages
const m = (...js) => [{ id: 2, nom: "Aravis", alt: 2300, jours: js.map(([jour, statut, neige_cm, vent_kmh = 20]) => ({ jour, statut, neige_cm, vent_kmh })) }];
let t = trier(m(["2026-12-26", "poudreuse", 25]), {}, "2026-12-22");
assert.equal(t.nouvelles.length, 1);
t = trier(m(["2026-12-26", "poudreuse", 28]), t.etat, "2026-12-23");
assert.equal(t.nouvelles.length + t.annulees.length, 0); // même alerte
t = trier(m(["2026-12-26", "non", 10], ["2026-12-27", "poudreuse", 27]), t.etat, "2026-12-23");
assert.equal(t.nouvelles.length + t.annulees.length, 0); // la chute a glissé d'un jour
t = trier(m(["2026-12-26", "non", 15], ["2026-12-27", "poudreuse", 45]), t.etat, "2026-12-24");
assert.equal(t.nouvelles[0].avant_cm, 25); // nette hausse
t = trier(m(["2026-12-26", "non", 3], ["2026-12-27", "non", 16]), t.etat, "2026-12-25");
assert.deepEqual(t.annulees.map((d) => d.jour), ["2026-12-26"]);
t = trier(m(["2026-12-27", "vent", 40, 60]), t.etat, "2026-12-26");
assert.deepEqual(t.annulees.map((d) => d.statut), ["vent"]);
assert.deepEqual(t.etat, { alertes: {} });
console.log("poudreuse : ok");
