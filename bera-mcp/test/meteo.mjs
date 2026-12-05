import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const c = new Client({ name: "t", version: "0" });
await c.connect(new StdioClientTransport({ command: "node", args: ["server.js"], env: { ...process.env, NODE_USE_ENV_PROXY: "1" } }));
for (let k=0;k<2;k++){ const t=Date.now();
const r = await c.callTool({ name: "meteo_prevision", arguments: { massifs: ["Aravis","Bauges","Mont-Blanc"], points:[{nom:"Grand Combin",lat:45.94,lon:7.3,alt:3000}], jours:["2026-12-06","2026-12-07"] } });
console.log(r.content[0].text, "\n", Date.now()-t, "ms"); }
await c.close();
