// Récupère les collectives ski de rando à venir depuis l'API publique du site du CAF Annecy
// (pas besoin d'être connecté) et écrit le CSV du tableau de bord.
//
// Usage : node sorties-collectives.mjs sortie.csv [ancien.csv]
//   sortie.csv : id, titre, debut, fin, encadrants, places (même format que datasets/sorties)
//   ancien.csv : CSV actuel du tableau de bord, pour lister les sorties nouvelles et disparues
// Affiche en JSON : {total, nouvelles: [...], disparues: [...], change}
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const API = "https://collectives.cafannecy.fr/api/events/";
const [, , outFile, oldFile] = process.argv;
if (!outFile) {
  console.error("Usage : node sorties-collectives.mjs sortie.csv [ancien.csv]");
  process.exit(2);
}

// Types d'événement et titres qui ne sont pas des sorties sur le terrain
const TYPES_EXCLUS = new Set(["soiree", "benevolat"]);
const TITRES_EXCLUS = /soir[ée]e|fondue|plantent des arbres|entretien du mat[ée]riel/i;
const STATUT_ANNULE = 2;

const aujourdhui = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());

async function tous() {
  const ev = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`${API}?size=200&page=${page}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`API collectives : HTTP ${res.status}`);
    const j = await res.json();
    ev.push(...j.data);
    if (page >= (j.last_page || 1)) return ev;
  }
}

const casse = (s) =>
  s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

function lireCsv(f) {
  const lignes = readFileSync(f, "utf8").trim().split("\n");
  const ids = new Map();
  for (const l of lignes.slice(1)) {
    const m = l.match(/^"?(\d+)"?,"?((?:[^"]|"")*)"?,"?([\d-]+)/);
    if (m) ids.set(m[1], { titre: m[2].replace(/""/g, '"'), debut: m[3] });
  }
  return ids;
}

const ev = await tous();
const sorties = ev
  .filter((e) => e.activity_types.some((a) => a.short === "ski_rando"))
  .filter((e) => e.status !== STATUT_ANNULE)
  .filter((e) => !TYPES_EXCLUS.has(e.event_type?.short))
  .filter((e) => !TITRES_EXCLUS.test(e.title))
  .filter((e) => e.end.slice(0, 10) >= aujourdhui)
  .sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)
  .map((e) => ({
    id: String(e.id),
    titre: e.title.trim(),
    debut: e.start.slice(0, 10),
    fin: e.end.slice(0, 10),
    encadrants: e.leaders.map((l) => casse(l.full_name.trim())).join(" | "),
    places: e.num_slots,
  }));

const csv =
  ['"id","titre","debut","fin","encadrants","places"']
    .concat(sorties.map((s) => [s.id, s.titre, s.debut, s.fin, s.encadrants, s.places].map(q).join(",")))
    .join("\n") + "\n";
writeFileSync(outFile, csv);

const res = { total: sorties.length, nouvelles: [], disparues: [], change: true };
if (oldFile && existsSync(oldFile)) {
  const anciens = lireCsv(oldFile);
  const nouveaux = new Set(sorties.map((s) => s.id));
  res.nouvelles = sorties.filter((s) => !anciens.has(s.id)).map(({ id, titre, debut, encadrants }) => ({ id, titre, debut, encadrants }));
  // Disparues : encore à venir dans l'ancien CSV mais absentes de l'API (annulées ou supprimées)
  res.disparues = [...anciens]
    .filter(([id, s]) => !nouveaux.has(id) && s.debut >= aujourdhui)
    .map(([id, s]) => ({ id, titre: s.titre, debut: s.debut }));
  res.change = csv !== readFileSync(oldFile, "utf8");
}
console.log(JSON.stringify(res, null, 1));
