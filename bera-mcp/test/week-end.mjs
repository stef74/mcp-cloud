// Classement du week-end, sans réseau ; --direct lance un vrai classement.
import assert from "node:assert/strict";
import { weekEnd, instantParis, tranchesBera, risqueJour, exclusionAvalanche, noter, plusRecent, perime, classer, formatWeekEnd } from "../week-end.js";
import { versBera, reunir } from "../voisins.js";
import { parseCAAML } from "../eaws.js";

assert.deepEqual(weekEnd("2026-12-24"), ["2026-12-26", "2026-12-27"]);
assert.deepEqual(weekEnd("2026-12-26"), ["2026-12-26", "2026-12-27"]);
assert.deepEqual(weekEnd("2026-12-27"), ["2026-12-27"]);
assert.equal(new Date(instantParis("2026-12-26", 6)).toISOString(), "2026-12-26T05:00:00.000Z");
assert.equal(new Date(instantParis("2026-07-04", 6)).toISOString(), "2026-07-04T04:00:00.000Z");
assert.deepEqual(tranchesBera({ neige_fraiche: { jours: [{ date: "2026-12-23", mini_cm: 5, maxi_cm: 10 }, { date: "2026-12-24", mini_cm: null, maxi_cm: null }] } }), { "2026-12-23": 7.5 });

// Bulletin du jeudi soir : couvre vendredi et samedi, pas dimanche
const b = { validite: "2026-12-25T18:00:00", date_bulletin: "2026-12-24T16:00:00", risque: { maxi: 3 }, risque_j2: { maxi: 2, date: "2026-12-26T00:00:00" } };
assert.deepEqual(risqueJour(b, "2026-12-25"), { niveau: 3 });
assert.deepEqual(risqueJour(b, "2026-12-26"), { niveau: 2 });
assert.deepEqual(risqueJour(b, "2026-12-27"), { niveau: 2, estime: true, dernier: "2026-12-26" });
assert.equal(risqueJour(b, "2026-12-27", 12, 50).niveau, 3);
assert.equal(risqueJour(b, "2026-12-27", 60).niveau, 4);
assert.equal(risqueJour(null, "2026-12-27").niveau, null);
assert.equal(perime(b, Date.parse("2026-12-25T16:59:00Z")), false);
assert.equal(perime(b, Date.parse("2026-12-25T17:01:00Z")), true);
assert.equal(plusRecent(b, { date_bulletin: "2026-12-23T16:00:00" }), b);

// L'avalanche écarte, quelle que soit la neige
const N = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
assert.match(exclusionAvalanche({ niveau: 4 }, []), /4\/5/);
assert.match(exclusionAvalanche({ niveau: 3 }, N), /orientations/);
assert.equal(exclusionAvalanche({ niveau: 3 }, N.slice(0, 5)), null);
assert.equal(exclusionAvalanche({ niveau: 2 }, N), null);
const beau = { vent_crete_kmh: 15, iso0_m: 1500, nuages_pct: 10, precip_mm: 0, neige_cm: 0 };
const note = (x) => noter({ fraiche_cm: 40, sol_cm: 150, meteo: beau, risque: { niveau: 2 }, route_min: 40, ...x }).note;
assert.equal(note({ risque: { niveau: 3 } }), 6);
assert.ok(note({}) > 9);
assert.ok(note({ meteo: { ...beau, vent_crete_kmh: 50 } }) < note({}));
assert.ok(note({ meteo: { ...beau, precip_mm: 5 } }) < note({}));

// Suisse et Aoste : CAAML ramené aux champs du BERA
const caaml = (niveau, aspects, tendance) => versBera(parseCAAML({
  publicationTime: "2026-12-24T16:00:00Z", validTime: { startTime: "2026-12-24T16:00:00Z", endTime: "2026-12-25T16:00:00Z" },
  regions: [{ regionID: "IT-23-AO-14" }], dangerRatings: [{ mainValue: niveau, validTimePeriod: "all_day" }],
  avalancheProblems: [{ problemType: "wind_slab", aspects, elevation: { lowerBound: "2200" } }, { problemType: "gliding_snow", aspects: N, elevation: { upperBound: "2400" } }],
  tendency: tendance && [{ tendencyType: tendance, validTime: { startTime: "2026-12-25T16:00:00Z", endTime: "2026-12-26T16:00:00Z" } }],
}, "aoste"));
const v = caaml("moderate", ["N", "NE"], "increasing");
assert.equal(v.validite, "2026-12-25T16:59:59");
const minuit = versBera({ ...parseCAAML({ publicationTime: "2026-12-24T16:00:00Z", validTime: { startTime: "2026-12-24T23:00:00Z", endTime: "2026-12-25T23:00:00Z" }, regions: [], dangerRatings: [{ mainValue: "moderate", validTimePeriod: "all_day" }] }, "aoste") });
assert.equal(risqueJour(minuit, "2026-12-26").estime, true); // valable jusqu'à minuit : samedi n'est pas couvert
assert.deepEqual(v.orientations_critiques, ["N", "NE"]); // les glissements ne comptent pas
assert.equal(v.risque.altitude_seuil, "2200");
assert.deepEqual(risqueJour(v, "2026-12-25"), { niveau: 2 });
assert.equal(risqueJour(v, "2026-12-26").niveau, 3); // tendance à la hausse
assert.equal(risqueJour(caaml("moderate", ["N"], "decreasing"), "2026-12-26").niveau, 2); // jamais abaissé
const u = reunir([v, caaml("considerable", ["W"])]);
assert.equal(u.risque.maxi, 3);
assert.deepEqual(u.orientations_critiques, ["N", "NE", "W"]);
console.log("week-end : ok");
if (process.argv.includes("--direct")) console.log(formatWeekEnd(await classer()));
