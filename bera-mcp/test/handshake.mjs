import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const c = new Client({ name: "test", version: "0" });
await c.connect(new StdioClientTransport({ command: "node", args: ["server.js"] }));
console.log((await c.listTools()).tools.map(t => t.name));
const r = await c.callTool({ name: "bera_bulletin", arguments: { massif: "Aravis" } });
console.log(r.content[0].text);
console.log((await c.callTool({ name: "bera_liste_massifs", arguments: { zone: "alpes-nord" } })).content[0].text.split("\n").length, "massifs Alpes du Nord");
await c.close();
