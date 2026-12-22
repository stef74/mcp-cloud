#!/usr/bin/env node
// Alerte poudreuse autour d'Annecy, de demain à J+4. Usage : alerte-poudreuse.mjs [--etat fichier.json] [--tableau]
// Affiche RIEN ou le message à envoyer. Le nouvel état est écrit dans <etat>.nouveau : le renommer une fois le message envoyé.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { prevoir, trier, plusJours, jourParis } from "../poudreuse.js";
import { bulletin } from "../api.js";

const i = process.argv.indexOf("--etat");
const fichier = i > 0 ? process.argv[i + 1] : null;
const etat = fichier && existsSync(fichier) ? JSON.parse(readFileSync(fichier, "utf8")) : {};
const auj = jourParis();
const jours = [1, 2, 3, 4].map((n) => plusJours(auj, n));

const { massifs, erreurs } = await prevoir(jours);
const ko = Object.keys(erreurs);
if (ko.length) console.error(`Modèles indisponibles : ${ko.join(", ")}`);
// Demain sans avis : c'est une panne, pas un jour sans neige
if (massifs.every((m) => m.jours[0].statut === "indetermine")) throw new Error("trop peu de modèles disponibles pour demain");

if (process.argv.includes("--tableau")) {
  for (const m of massifs) for (const d of m.jours) console.error(`${m.nom} | ${d.jour} | ${d.statut} | neige ${d.neige_cm} cm (${d.neige_min} à ${d.neige_max}), ${d.pour}/${d.modeles} modèles | vent ${d.vent_kmh} km/h | pluie ${d.pluie_mm} mm`);
}

const { nouvelles, annulees, etat: nouveau } = trier(massifs, etat, auj);
const fmtJour = (j) => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${j}T12:00Z`));

async function risque(id) {
  try {
    const { b } = await bulletin(id);
    const j2 = b.risque_j2;
    if (!b.risque?.maxi) throw new Error("risque non chiffré");
    return `risque avalanche ${b.risque.maxi}/5 le ${fmtJour(b.validite.slice(0, 10))}${j2?.maxi ? `, ${j2.maxi}/5 le lendemain` : ""}`;
  } catch (e) {
    console.error(`BERA ${id} : ${e.message}`);
    return "bulletin avalanche indisponible, à lire avant de sortir";
  }
}

const L = [];
if (nouvelles.length) {
  const risques = Object.fromEntries(await Promise.all([...new Set(nouvelles.map((n) => n.id))].map(async (id) => [id, await risque(id)])));
  L.push("**Alerte poudreuse**");
  for (const jour of [...new Set(nouvelles.map((n) => n.jour))].sort()) {
    L.push("", `**${fmtJour(jour)} matin**`);
    for (const n of nouvelles.filter((x) => x.jour === jour).sort((a, b) => b.neige_cm - a.neige_cm))
      L.push(`- **${n.nom}** (${n.alt} m) : ~${n.neige_cm} cm en 24 h${n.avant_cm ? ` (${n.avant_cm} annoncés avant)` : ""}, vent ${n.vent_kmh} km/h, ${n.pour} modèles sur ${n.modeles} ; ${risques[n.id]}`);
  }
  L.push("", "Une forte chute fait monter le risque d'avalanche, souvent au-delà du bulletin du jour : relis celui de la veille au soir.");
}
if (annulees.length) {
  const raison = { non: (d) => `plus que ~${d.neige_cm} cm`, vent: (d) => `trop de vent, ${d.vent_kmh} km/h`, pluie: () => "pluie attendue" };
  if (L.length) L.push("");
  L.push("**Ne tient plus**", ...annulees.map((d) => `- ${d.nom}, ${fmtJour(d.jour)} : ${raison[d.statut](d)}`));
}
console.log(L.length ? L.join("\n") : "RIEN");
if (fichier) writeFileSync(`${fichier}.nouveau`, JSON.stringify(nouveau, null, 1));
