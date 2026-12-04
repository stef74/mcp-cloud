// Lecture et mise en forme du XML BRA (Bulletin d'estimation du Risque d'Avalanche).
import { XMLParser } from "fast-xml-parser";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  textNodeName: "#text",
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
});

export const NIVEAUX = { 1: "1 - faible", 2: "2 - limité", 3: "3 - marqué", 4: "4 - fort", 5: "5 - très fort" };
// Situations avalancheuses typiques (nomenclature EAWS utilisée par Météo-France)
const SAT = {
  1: "neige fraîche",
  2: "neige ventée (plaques à vent)",
  3: "sous-couche fragile persistante",
  4: "neige humide",
  5: "avalanches de glissement",
  6: "situation favorable",
};
const ORIENTATIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

// Accès insensible à la casse à un enfant
function child(node, name) {
  if (!node || typeof node !== "object") return undefined;
  const k = Object.keys(node).find((x) => x.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : node[k];
}
const list = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function text(node) {
  if (node === undefined || node === null) return "";
  if (typeof node !== "object") return String(node).trim();
  if (Array.isArray(node)) return node.map(text).filter(Boolean).join("\n");
  const parts = [];
  for (const [k, v] of Object.entries(node)) {
    if (k === "#text") parts.push(String(v).trim());
    else if (typeof v === "object") parts.push(text(v));
  }
  return parts.filter(Boolean).join("\n");
}
const clean = (s) => (s || "").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();

function niveau(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

export function parseBRA(xml) {
  const doc = parser.parse(xml);
  const rootKey = Object.keys(doc).find((k) => !k.startsWith("?"));
  const root = doc[rootKey];
  if (rootKey && rootKey.toLowerCase() === "message") {
    const msg = clean(text(root)).split("\n")[0];
    const err = new Error(msg || "Pas de bulletin pour ce massif.");
    err.pasDeBulletin = true;
    throw err;
  }
  if (!root || typeof root !== "object") throw new Error("XML BRA illisible");

  const b = {
    massif: root.MASSIF || root.massif || null,
    id: root.ID || null,
    date_bulletin: root.DATEBULLETIN || null,
    echeance: root.DATEECHEANCE || null,
    validite: root.DATEVALIDITE || null,
    amendement: root.AMENDEMENT === "true" || root.AMENDEMENT === true,
  };

  // Cartouche risque
  const cart = child(root, "CARTOUCHERISQUE") || {};
  const r = child(cart, "RISQUE") || {};
  b.risque = {
    maxi: niveau(r.RISQUEMAXI),
    niveau1: niveau(r.RISQUE1),
    evolution1: niveau(r.EVOLURISQUE1),
    loc1: r.LOC1 || null,
    niveau2: niveau(r.RISQUE2),
    evolution2: niveau(r.EVOLURISQUE2),
    loc2: r.LOC2 || null,
    altitude_seuil: r.ALTITUDE || null,
    commentaire: clean(r.COMMENTAIRE || text(child(r, "COMMENTAIRE"))) || null,
  };
  if (!b.risque.maxi) {
    const ns = [b.risque.niveau1, b.risque.niveau2, b.risque.evolution1, b.risque.evolution2].filter(Boolean);
    b.risque.maxi = ns.length ? Math.max(...ns) : null;
  }
  const pente = child(cart, "PENTE") || {};
  b.risque_j2 = {
    maxi: niveau(r.RISQUEMAXIJ2),
    date: r.DATE_RISQUE_J2 || null,
    texte: clean(text(child(cart, "RisqueJ2"))) || null,
    commentaire: clean(text(child(cart, "CommentaireRisqueJ2"))) || null,
  };
  b.orientations_critiques = ORIENTATIONS.filter((o) => String(pente[o]).toLowerCase() === "true");
  b.pente_commentaire = clean(text(child(pente, "COMMENTAIRE")) || pente.COMMENTAIRE || "") || null;
  b.departs_naturels = clean(text(child(cart, "NATUREL"))) || null;
  b.declenchements_accidentels = clean(text(child(cart, "ACCIDENTEL"))) || null;
  b.resume = clean(text(child(cart, "RESUME"))) || null;
  b.avis = clean(text(child(cart, "AVIS"))) || null;
  b.vigilance = clean(text(child(cart, "VIGILANCE"))) || null;

  // Situations avalancheuses typiques (SitAvalTyp SAT1/SAT2)
  const sat = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (/^sitavaltyp$/i.test(k)) {
        for (const x of list(v)) for (const [a, code] of Object.entries(x || {})) if (/^SAT\d/.test(a) && code !== "") sat.push(SAT[code] || `situation ${code}`);
      } else if (typeof v === "object") walk(v);
    }
  };
  walk(root);
  b.situations_avalancheuses = [...new Set(sat)];

  // Stabilité, qualité de la neige
  const sec = (name) => {
    const n = child(root, name);
    if (!n) return null;
    const titre = clean(text(child(n, "TITRE")));
    const texte = clean(text(child(n, "TEXTESANSTITRE")) || text(child(n, "TEXTE")));
    return { titre: titre || null, texte: texte || null };
  };
  b.stabilite = sec("STABILITE");
  b.qualite_neige = sec("QUALITE");

  // Enneigement
  const enn = child(root, "ENNEIGEMENT");
  if (enn) {
    b.enneigement = {
      limite_nord: enn.LimiteNord || text(child(enn, "LimiteNord")) || null,
      limite_sud: enn.LimiteSud || text(child(enn, "LimiteSud")) || null,
      date: enn.DATE || null,
      hauteurs: list(child(enn, "NIVEAU")).map((x) => ({ altitude: Number(x.ALTI), nord_cm: Number(x.N), sud_cm: Number(x.S) })),
    };
  }

  // Neige fraîche (24 h, observée puis prévue) et pluie
  const bsh = child(root, "BSH");
  const nf = child(root, "NEIGEFRAICHE") || child(bsh, "NEIGEFRAICHE");
  const num = (v) => (v === undefined || v === "" || v === "-1" ? null : Number(v));
  const n24 = list(child(nf, "NEIGE24H"));
  if (n24.length) {
    b.neige_fraiche = {
      altitude_reference: (nf && (nf.ALTITUDESS || nf.ALTITUDE)) || null,
      jours: n24.map((x) => ({
        date: (x.DATE || "").slice(0, 10),
        mini_cm: num(x.SS24Min ?? x.SS241),
        maxi_cm: num(x.SS24Max ?? x.SS242),
        pluie_mm: num(x.RR24),
      })),
    };
  }
  const hr = list(child(child(bsh, "RISQUES"), "RISQUE"));
  if (hr.length) b.historique_risque = hr.map((x) => ({ date: (x.DATE || "").slice(0, 10), maxi: niveau(x.RISQUEMAXI) }));

  // Météo
  const met = child(root, "METEO");
  if (met) {
    b.meteo = {
      altitude_vent1: met.ALTITUDEVENT1 || null,
      altitude_vent2: met.ALTITUDEVENT2 || null,
      echeances: list(child(met, "ECHEANCE")).map((e) => ({
        date: e.DATE,
        mer_de_nuages: e.MERNUAGES && e.MERNUAGES !== "-1" ? e.MERNUAGES : null,
        pluie_neige_m: e.PLUIENEIGE && e.PLUIENEIGE !== "-1" ? e.PLUIENEIGE : null,
        iso0_m: e.ISO0 && e.ISO0 !== "-1" ? e.ISO0 : null,
        iso_moins10_m: e.ISO10 && e.ISO10 !== "-1" ? e.ISO10 : null,
        vent1: e.DD1 ? `${e.DD1} ${e.FF1} km/h` : null,
        vent2: e.DD2 ? `${e.DD2} ${e.FF2} km/h` : null,
      })),
      commentaire: clean(text(child(met, "COMMENTAIRE"))) || null,
    };
  }

  // Tendance des jours suivants
  const tend = child(root, "TENDANCES");
  if (tend) b.tendances = list(child(tend, "TENDANCE")).map((t) => ({ date: t.DATE, valeur: t.VALEUR }));

  return b;
}

const fmtTend = { "-1": "baisse", "0": "stable", "1": "hausse" };

export function formatBRA(b) {
  const L = [];
  const r = b.risque;
  L.push(`# BERA ${b.massif || ""}`.trim());
  L.push(`Émis le ${b.date_bulletin || "?"}, valable jusqu'au ${b.validite || b.echeance || "?"}${b.amendement ? " (BULLETIN AMENDÉ)" : ""}`);
  L.push("");
  L.push(`## Risque : ${NIVEAUX[r.maxi] || "non estimé"}`);
  if (r.niveau1) L.push(`- ${r.loc1 || "Partout"} : ${NIVEAUX[r.niveau1]}${r.evolution1 ? ` puis ${NIVEAUX[r.evolution1]}` : ""}`);
  if (r.niveau2) L.push(`- ${r.loc2 || ""} : ${NIVEAUX[r.niveau2]}${r.evolution2 ? ` puis ${NIVEAUX[r.evolution2]}` : ""}`);
  if (r.commentaire) L.push(`- Commentaire : ${r.commentaire}`);
  if (b.risque_j2?.maxi || b.risque_j2?.commentaire) L.push(`- Lendemain (${(b.risque_j2.date || "").slice(0, 10)}) : ${NIVEAUX[b.risque_j2.maxi] || b.risque_j2.texte || "?"}${b.risque_j2.commentaire ? ` — ${b.risque_j2.commentaire}` : ""}`);
  if (b.orientations_critiques.length) L.push(`- Pentes les plus dangereuses : ${b.orientations_critiques.join(", ")}${b.pente_commentaire ? ` (${b.pente_commentaire})` : ""}`);
  if (b.situations_avalancheuses.length) L.push(`- Situations avalancheuses : ${b.situations_avalancheuses.join(" | ")}`);
  if (b.resume && !/^Départs spontanés/i.test(b.resume)) L.push(`\n**Résumé** : ${b.resume}`);
  if (b.departs_naturels) L.push(`\n**Départs spontanés** : ${b.departs_naturels}`);
  if (b.declenchements_accidentels) L.push(`\n**Déclenchements skieurs** : ${b.declenchements_accidentels}`);
  if (b.avis) L.push(`\n**Avis** : ${b.avis}`);
  if (b.vigilance) L.push(`\n**Vigilance** : ${b.vigilance}`);
  if (b.stabilite?.texte) L.push(`\n## Stabilité du manteau${b.stabilite.titre ? ` — ${b.stabilite.titre}` : ""}\n${b.stabilite.texte}`);
  if (b.qualite_neige?.texte) L.push(`\n## Qualité de la neige${b.qualite_neige.titre ? ` — ${b.qualite_neige.titre}` : ""}\n${b.qualite_neige.texte}`);
  if (b.enneigement) {
    const e = b.enneigement;
    L.push(`\n## Enneigement`);
    if (e.limite_nord || e.limite_sud) L.push(`Limite skiable : nord ${e.limite_nord || "?"} m, sud ${e.limite_sud || "?"} m`);
    if (e.hauteurs.length) L.push(e.hauteurs.map((h) => `- ${h.altitude} m : nord ${h.nord_cm} cm, sud ${h.sud_cm} cm`).join("\n"));
  }
  if (b.neige_fraiche?.jours?.length) {
    L.push(`\n## Neige fraîche (24 h${b.neige_fraiche.altitude_reference ? `, à ${b.neige_fraiche.altitude_reference} m` : ""})`);
    L.push(b.neige_fraiche.jours.map((j) => `- ${j.date} : ${j.mini_cm ?? "?"}–${j.maxi_cm ?? "?"} cm${j.pluie_mm ? `, précipitations ${j.pluie_mm} mm` : ""}`).join("\n"));
  }
  if (b.meteo?.echeances?.length) {
    L.push(`\n## Météo (vent à ${b.meteo.altitude_vent1 || "?"} m / ${b.meteo.altitude_vent2 || "?"} m)`);
    for (const e of b.meteo.echeances) {
      const bits = [e.iso0_m && `iso 0 °C ${e.iso0_m} m`, e.pluie_neige_m && `pluie-neige ${e.pluie_neige_m} m`, e.mer_de_nuages && `mer de nuages ${e.mer_de_nuages} m`, (e.vent1 || e.vent2) && `vent ${[e.vent1, e.vent2].filter(Boolean).join(" / ")}`].filter(Boolean);
      L.push(`- ${e.date} : ${bits.join(", ")}`);
    }
    if (b.meteo.commentaire) L.push(b.meteo.commentaire);
  }
  if (b.historique_risque?.length) L.push(`\n## Risque des 7 derniers jours\n` + b.historique_risque.map((h) => `${h.date.slice(5)} : ${h.maxi ?? "?"}`).join(" · "));
  if (b.tendances?.length) L.push(`\n## Tendance du risque\n` + b.tendances.map((t) => `- ${t.date} : ${fmtTend[t.valeur] || t.valeur}`).join("\n"));
  return L.join("\n");
}

export { text as xmlText, parser as xmlParser };
