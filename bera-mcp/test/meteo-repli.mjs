// Sans réseau : vérifie le repli MET Norway et les messages d'erreur (fetch simulé).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.TMPDIR = mkdtempSync(join(tmpdir(), "meteo-repli-")); // cache isolé
delete process.env.OPENMETEO_API_KEY;
const { previsions } = await import("../meteo.js");

const pt = [{ nom: "Aravis", lat: 45.9, lon: 6.45, alt: 2300 }];
const quota = () => new Response('{"error":true,"reason":"Daily API request limit exceeded."}', { status: 429 });
const coupe = () => { throw new TypeError("fetch failed"); };
const metno = () => Response.json({ properties: { timeseries: [{ time: "2026-12-23T11:00:00Z", data: { instant: { details: { air_temperature: -5, wind_speed: 10, cloud_area_fraction: 20 } }, next_1_hours: { details: { precipitation_amount: 0 } } } }] } });
let appels = [];
const simule = (om, mn) => { appels = []; globalThis.fetch = async (u) => { const h = new URL(u).hostname; appels.push(h); return h === "api.met.no" ? mn() : om(); }; };

// Les deux sources bloquées : les deux hôtes sont nommés, avec la piste réseau
simule(coupe, coupe);
await assert.rejects(previsions(pt, ["2026-12-23"]), /api\.open-meteo\.com injoignable.*api\.met\.no injoignable.*accès réseau/);

// Quota journalier : une seule tentative, puis MET Norway
simule(quota, metno);
const r = await previsions(pt, ["2026-12-23"]);
assert.equal(r.source, "MET Norway (secours)");
assert.match(r.erreur_open_meteo, /Daily/);
assert.equal(r.points[0].jours[0].vent_crete_kmh, 36);
assert.deepEqual(appels, ["api.open-meteo.com", "api.met.no"]);

// Deuxième demande identique : cache, aucun appel
appels = [];
assert.equal((await previsions(pt, ["2026-12-23"])).cache, true);
assert.equal(appels.length, 0);
console.log("ok");
