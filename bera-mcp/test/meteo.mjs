// En direct : 3 appels Open-Meteo au plus (la 2e demande identique sort du cache).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const c = new Client({ name: "t", version: "0" });
await c.connect(new StdioClientTransport({ command: "node", args: ["server.js"], env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }));
const jour = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
const call = async (args) => {
  const t = Date.now();
  const r = await c.callTool({ name: "meteo_prevision", arguments: args });
  console.log(r.isError ? "[ERREUR]" : "", r.content[0].text, "\n", Date.now() - t, "ms\n");
};
const simple = { massifs: ["Aravis", "Bauges", "Mont-Blanc"], points: [{ nom: "Grand Combin", lat: 45.94, lon: 7.3, alt: 3000 }], jours: [jour(1), jour(2)] };
await call(simple);
await call(simple);
await call({ massifs: ["Aravis", "Queyras", "Mercantour", "Haute-Bigorre"], jours: [jour(1), jour(4)], comparer: true });
await call({ massifs: ["Aravis"], jours: [jour(1)], modeles: ["tous"] });
await c.close();
