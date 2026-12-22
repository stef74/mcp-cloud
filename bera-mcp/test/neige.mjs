// Croisement neige mesurée x sorties, sans réseau ; --direct interroge les vraies sources via le MCP.
import assert from "node:assert/strict";
import { rubriques, altChaussage, phrasesAvalanche, sansPics, hauteurA, hauteurBera, chaussageBera, croiser, midiParis } from "../neige.js";

const r = rubriques("Météo/températures : beau<br>Conditions d'accès/altitude du parking : 1400m<br>Altitude de chaussage/déchaussage : 1450m<br>Conditions pour le ski : très bonnes<br><br>Conditions nivo et activité avalancheuse : RAS");
assert.deepEqual(r, { chaussage: "1450m", ski: "très bonnes", nivo: "RAS" });
assert.equal(rubriques("Conditions pour le ski : bof").chaussage, "");
assert.equal(altChaussage("1310 / 1410", 1180), 1310);
assert.equal(altChaussage("départ a ski du parking", 1430), 1430);
assert.equal(altChaussage("à la moitié du chemin, possible depuis la voiture", 950), null);
assert.equal(altChaussage("portage 10min", 1239), null);
assert.equal(altChaussage("", 1239), null);
assert.equal(phrasesAvalanche("Belle journée. Une plaque est partie hier.<br>Retour au parking."), "Une plaque est partie hier.");
assert.equal(phrasesAvalanche("Belle journée."), "");
console.log("lecture : ok");

const H = 3600e3, t0 = Date.parse("2026-12-18T00:00:00Z");
const serie = (...v) => v.map((cm, i) => [t0 + i * H, cm]);
assert.deepEqual(sansPics(serie(130, 130, 131, 131, 132, 540, 541, 541, 134, 135, 135, 135)).map((x) => x[1]), [130, 130, 131, 131, 132, 134, 135, 135, 135]);
assert.equal(hauteurA([[t0, 70], [t0 + 10 * H, 80]], t0 + 5 * H), 75);
assert.equal(hauteurA([[t0, 70], [t0 + 30 * H, 80]], t0 + 5 * H), null);
assert.equal(hauteurA([[t0, 70]], t0 + 2 * H), 70);
assert.equal(new Date(midiParis("2026-12-20")).toISOString(), "2026-12-20T11:00:00.000Z");
assert.equal(new Date(midiParis("2026-07-20")).toISOString(), "2026-07-20T10:00:00.000Z");
console.log("mesures : ok");

const enneigement = { limite_nord: "900", limite_sud: "900", hauteurs: [{ altitude: 1000, nord_cm: 10, sud_cm: 10 }, { altitude: 1500, nord_cm: 80, sud_cm: 60 }] };
assert.deepEqual(hauteurBera(enneigement.hauteurs, 1250), { nord: 45, sud: 35 });
assert.equal(hauteurBera(enneigement.hauteurs, 2500), null);
const qualite_neige = { texte: "Enneigement :\nOn peut chausser les skis au-dessus de 1300 m. Vers 900/1300 m, un peu faible." };
assert.equal(chaussageBera({ enneigement, qualite_neige }).max, 1300);
const lim = chaussageBera({ enneigement, qualite_neige: { texte: "Limites skiables : Vers 1300/1500m, en tous versants." } });
assert.deepEqual([lim.min, lim.max], [1300, 1500]);
assert.equal(chaussageBera({ enneigement }).max, 900);

const st = [{ nom: "S", alt: 1430, dist_km: 8, neige_cm: 90, serie: Array.from({ length: 100 }, (_, i) => [t0 + i * H, i < 60 ? 56 : 90]) }];
const base = { stations: st, enneigement, qualite_neige, depuis: "2026-12-15", aujourdhui: "2026-12-22", maintenant: t0 + 99 * H };
const x = croiser({ ...base, sorties: [{ jour: "2026-12-19", chaussage: 1350, note: 4 }, { jour: "2026-12-16", chaussage: 1400, note: 2 }, { jour: "2026-12-16", chaussage: 1300, note: 3 }] });
assert.match(x.constats[0], /\+34 cm/);
assert.match(x.constats[1], /concordent/);
assert.match(x.constats[2], /mesure 90 cm/);
assert.equal(x.jours.find((j) => j.jour === "2026-12-21").gain24_cm, 34 - (hauteurA(st[0].serie, midiParis("2026-12-20")) - 56));
assert.match(croiser({ ...base, sorties: [{ jour: "2026-12-19", chaussage: 2100 }] }).constats[1], /Trop peu/);
assert.match(croiser({ ...base, sorties: [] }).constats[0], /Aucune sortie/);
assert.match(croiser({ ...base, stations: [], sorties: [] }).constats[0], /Aucune station/);
console.log("croisement : ok");

if (process.argv.includes("--direct")) {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const c = new Client({ name: "t", version: "0" });
  await c.connect(new StdioClientTransport({ command: "node", args: ["server.js"], env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }));
  const res = await Promise.all(["Aravis", "Mont-Blanc", "Beaufortain", "Queyras", "Haute-Tarentaise", "Cinto-Rotondo"].map((massif) => c.callTool({ name: "neige_reelle", arguments: { massif } })));
  for (const { content, isError } of res) console.log(isError ? "ERREUR" : "ok", content[0].text.split("\n").slice(0, 9).join("\n").slice(0, 1500), "\n");
  await c.close();
}
