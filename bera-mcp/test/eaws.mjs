// Bulletins italiens. Sans option : hors réseau. --live : appelle AINEVA à travers le serveur MCP.
import assert from "node:assert/strict";
import { SECTEURS, trouverSecteur, parseCAAML, formatItalie } from "../eaws.js";

const base = { bulletinID: "x", publicationTime: "2026-12-21T16:00:00Z", validTime: { startTime: "2026-12-21T23:00:00Z", endTime: "2026-12-22T23:00:00Z" }, regions: [{ regionID: "IT-21-TO-01", name: "Alpi Graie di confine" }] };
const d = (mainValue, validTimePeriod, elevation) => ({ mainValue, validTimePeriod, elevation });
const p = (r, extra) => parseCAAML({ ...base, dangerRatings: r, ...extra }, "piemont");

assert.equal(SECTEURS.filter((s) => s.region === "aoste").length, 26);
assert.equal(SECTEURS.filter((s) => s.region === "piemont").length, 14);
assert.equal(new Set(SECTEURS.map((s) => s.id)).size, 40);

assert.equal(trouverSecteur("val veny").id, "IT-23-AO-22");
assert.equal(trouverSecteur("Valtournenche").id, "IT-23-AO-24"); // exact avant partiel
assert.equal(trouverSecteur("rhemes").id, "IT-23-AO-21");
assert.equal(trouverSecteur("it-21-to-05").id, "IT-21-TO-05");
assert.throws(() => trouverSecteur("Gressoney"), /plusieurs secteurs/);
assert.throws(() => trouverSecteur("Aravis"), /inconnu/);
assert.throws(() => trouverSecteur(""), /inconnu/);

// Deux tranches, toute la journée ; nom officiel et non celui du JSON
let b = p([d("considerable", "all_day", { lowerBound: "2300" }), d("low", "all_day", { upperBound: "2300" })]);
assert.deepEqual([b.risque.maxi, b.risque.niveau1, b.risque.loc1, b.risque.niveau2, b.risque.loc2, b.risque.altitude_seuil], [3, 1, "< 2300 m", 3, "> 2300 m", "2300"]);
assert.equal(b.secteurs[0].nom, "Vallées Germanasca et Pellice");
assert.equal(b.jour, "2026-12-22");
// Évolution dans la journée, mêmes tranches
b = p([d("low", "earlier"), d("moderate", "later")]);
assert.deepEqual([b.risque.maxi, b.risque.niveau1, b.risque.evolution1], [2, 1, 2]);
// Tranches différentes matin et après-midi : pas de résumé trompeur, le détail garde tout
b = p([d("low", "earlier"), d("moderate", "later", { upperBound: "2400" }), d("low", "later", { lowerBound: "2400" })]);
assert.deepEqual([b.risque.maxi, b.risque.niveau1, b.risque.detail.length], [2, null, 3]);
// Limite de la forêt, problèmes, HTML
b = p([d("high", "all_day", { lowerBound: "treeline" }), d("moderate", "all_day", { upperBound: "treeline" })], {
  avalancheProblems: [{ problemType: "wind_slab", aspects: ["W", "N"], elevation: { lowerBound: "treeline" }, avalancheSize: 2 }, { problemType: "wet_snow", aspects: ["S"], validTimePeriod: "later" }],
  avalancheActivity: { comment: "Un. <br/> <br/>Deux.<br/>" },
});
assert.equal(b.risque.altitude_seuil, "limite de la forêt");
assert.deepEqual(b.orientations_critiques, ["N", "S", "W"]);
assert.equal(b.danger, "Un.\nDeux.");
assert.match(formatItalie({ ...b, perime: true }, b.secteurs[0]), /PÉRIMÉ/);
assert.equal(p([d("no_snow", "all_day")]).risque.maxi, null);
console.log("Tests hors réseau : OK");

if (process.argv.includes("--live")) {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const c = new Client({ name: "test", version: "0" });
  await c.connect(new StdioClientTransport({ command: "node", args: ["server.js"], env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }));
  for (const a of [{}, { secteur: "Val Veny" }, { secteur: "Alpi Graie di confine", format: "json" }, { region: "aoste", date: "2026-07-01" }, { secteur: "Gressoney" }]) {
    const r = await c.callTool({ name: "bera_italie", arguments: a });
    console.log("\n>>>", JSON.stringify(a), r.isError ? "(erreur)" : "", "\n" + r.content[0].text.slice(0, 4500));
  }
  await c.close();
}
