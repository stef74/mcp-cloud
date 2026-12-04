#!/usr/bin/env node
// Croise les collectives à venir avec le BERA Météo-France du massif : altitude, orientations, pente.
//
// Usage : node scripts/bera-sorties.mjs entree.json dossier_sortie [--bulletins dossier_xml]
//
// entree.json :
// {
//   "massifs_suivis": ["Aravis", "Bauges", "Mont-Blanc", "Chablais", "Beaufortain"],
//   "sorties": [{
//     "id": 1234, "titre": "...", "debut": "2026-12-05", "fin": "2026-12-05",
//     "massif": "Aravis",              // nom Météo-France (Bornes = Aravis, Semnoz = Bauges) ; vide si inconnu
//     "alt_min": 1100, "alt_max": 2450, // départ et point haut (m) ; null si inconnus
//     "orientations": ["N", "NE"],      // orientations des pentes skiées/montées (camptocamp) ; [] si inconnues
//     "pente_max": 38, "cotation": "3.1", // l'un ou l'autre, facultatifs
//     "bera_externe": {"niveau": 3, "url": "https://...", "resume": "..."}, // hors France (SLF, AINEVA), facultatif
//     "meteo": "...", "niveau_meteo": "ok|moyen|eleve", "commentaire_meteo": "..." // facultatifs, fusionnés
//   }]
// }
//
// Écrit dans dossier_sortie : conditions.csv (une ligne par sortie) et bera.csv (une ligne par massif).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBRA, NIVEAUX } from "../bra.js";
import { trouverMassif } from "../massifs.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ORIENT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const RANG = { ok: 0, attente: 0, moyen: 1, eleve: 2 };
const URL_ALPES_NORD = "https://meteofrance.com/meteo-montagne/alpes-du-nord/risques-avalanche";

const [, , entree, sortieDir, ...rest] = process.argv;
if (!entree || !sortieDir) {
  console.error("Usage : node scripts/bera-sorties.mjs entree.json dossier_sortie [--bulletins dossier_xml]");
  process.exit(2);
}
const bulletinsDir = rest[0] === "--bulletins" ? rest[1] : null;
const input = JSON.parse(readFileSync(entree, "utf8"));
mkdirSync(sortieDir, { recursive: true });

// --- utilitaires ---------------------------------------------------------
const slug = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const urlBera = (m) => (m ? `https://meteofrance.com/meteo-montagne/${slug(m.nom)}` : URL_ALPES_NORD);
const jour = (iso) => (iso ? String(iso).slice(0, 10) : null);
const addDays = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const joursEntre = (a, b) => { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };
const normOrient = (o) => String(o).toUpperCase().replace("O", "W").trim();
const csvCell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (cols, rows) => [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
const maxNiv = (...ns) => ns.reduce((a, b) => (RANG[b] > RANG[a] ? b : a), "ok");

// Pente maxi déduite de la cotation (toponeige ou globale) si non fournie.
function penteDe(s) {
  if (s.pente_max) return Number(s.pente_max);
  const c = String(s.cotation || "");
  const t = c.match(/([1-5])\.[1-3]/);
  if (t) return { 1: 28, 2: 33, 3: 40, 4: 45, 5: 50 }[t[1]];
  const g = c.match(/\b(F|PD|AD|TD|D)[+-]?/);
  if (g) return { F: 30, PD: 35, AD: 40, D: 45, TD: 50 }[g[1]];
  return null;
}

// Bandes d'altitude du BERA : [{min, max, niveau, evolution}]
function bandes(r) {
  const seuil = r.altitude_seuil ? Number(r.altitude_seuil) : null;
  if (!seuil || !r.niveau2) return [{ min: 0, max: 9999, niveau: r.niveau1 || r.maxi, evolution: r.evolution1 }];
  const haut1 = String(r.loc1 || "").trim().startsWith(">");
  const b1 = { niveau: r.niveau1, evolution: r.evolution1 }, b2 = { niveau: r.niveau2, evolution: r.evolution2 };
  return haut1
    ? [{ min: seuil, max: 9999, ...b1 }, { min: 0, max: seuil, ...b2 }]
    : [{ min: 0, max: seuil, ...b1 }, { min: seuil, max: 9999, ...b2 }];
}
const txtBandes = (r) => {
  const bs = bandes(r);
  const f = (b) => `${b.niveau}${b.evolution && b.evolution !== b.niveau ? "→" + b.evolution : ""}`;
  if (bs.length === 1) return `${f(bs[0])} à toutes altitudes`;
  const bas = bs.find((b) => b.min === 0), haut = bs.find((b) => b.min > 0);
  return `${f(bas)} sous ${haut.min} m, ${f(haut)} au-dessus`;
};

// Altitudes où les pentes critiques s'appliquent, lues dans le commentaire de pente.
function altPentes(c) {
  const s = String(c || "").toLowerCase();
  const au = s.match(/(au[- ]dessus|>|sup[ée]rieur|plus de)\D{0,12}(\d{3,4})/);
  const sous = s.match(/(au[- ]dessous|en[- ]dessous|<|inf[ée]rieur|moins de)\D{0,12}(\d{3,4})/);
  return { min: au ? Number(au[2]) : 0, max: sous ? Number(sous[2]) : 9999 };
}

// --- bulletins -----------------------------------------------------------
const cacheB = new Map();
async function lireBulletin(m) {
  if (cacheB.has(m.id)) return cacheB.get(m.id);
  let res;
  try {
    let b;
    const f = bulletinsDir && join(bulletinsDir, `${m.id}.xml`);
    if (f && existsSync(f)) b = parseBRA(readFileSync(f, "utf8"));
    else {
      const { bulletin } = await import("../api.js");
      b = (await bulletin(m.id)).b;
    }
    res = { ok: true, b };
  } catch (e) {
    res = { ok: false, erreur: e.message, pasDeBulletin: !!e.pasDeBulletin };
  }
  cacheB.set(m.id, res);
  return res;
}

// Évalue une journée de sortie face au bulletin.
function evalJour(s, b, d) {
  const jourB = jour(b.validite || b.echeance);
  const r = b.risque;
  const pente = penteDe(s);
  const raide = pente != null && pente >= 35;
  const altMin = s.alt_min != null ? Number(s.alt_min) : null;
  const altMax = s.alt_max != null ? Number(s.alt_max) : null;
  const altConnue = altMax != null;
  const lo = altMin ?? (altMax != null ? altMax - 1000 : 0), hi = altMax ?? 9999;

  if (d === jourB) {
    const bs = bandes(r).filter((x) => x.max > lo && x.min < hi);
    const niv = Math.max(...(bs.length ? bs : bandes(r)).map((x) => Math.max(x.niveau || 0, x.evolution || 0)));
    // Orientations
    const crit = b.orientations_critiques || [];
    const so = (s.orientations || []).map(normOrient).filter((o) => ORIENT.includes(o));
    const ap = altPentes(b.pente_commentaire);
    const altOk = ap.max > lo && ap.min < hi;
    let recoupe;
    if (!crit.length) recoupe = "aucune pente signalée";
    else if (!altOk) recoupe = "non (hors altitudes des pentes critiques)";
    else if (!so.length) recoupe = "inconnue";
    else recoupe = so.some((o) => crit.includes(o)) ? "oui" : "non";
    const dansPentes = recoupe === "oui" || recoupe === "inconnue";

    let niveau = "ok";
    if (niv >= 4) niveau = "eleve";
    else if (niv === 3) niveau = dansPentes && crit.length ? "eleve" : "moyen";
    else if (niv === 2 && crit.length && dansPentes && (raide || pente == null)) niveau = "moyen";
    return { d, source: "BERA du jour", niv, niveau, recoupe, crit, so, raide, pente, altConnue };
  }
  if (b.risque_j2?.maxi && d === jour(b.risque_j2.date)) {
    const niv = b.risque_j2.maxi;
    return { d, source: "tendance J+2", niv, niveau: niv >= 4 ? "eleve" : niv === 3 ? "moyen" : "ok", recoupe: "", crit: [], so: [], tendance: true };
  }
  return null;
}

// --- traitement ----------------------------------------------------------
const maj = new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const conditions = [];
const massifsVus = new Map();
for (const nom of input.massifs_suivis || []) { const m = trouverMassif(nom); if (m) massifsVus.set(m.id, m); }

for (const s of input.sorties || []) {
  const debut = jour(s.debut), fin = jour(s.fin) || debut;
  const m = s.massif ? trouverMassif(s.massif) : null;
  const row = {
    id: s.id, date: debut, massif: m ? m.nom : s.massif || "", alt: s.alt_min || s.alt_max ? `${s.alt_min ?? "?"}–${s.alt_max ?? "?"} m` : "",
    orientations: (s.orientations || []).map(normOrient).join(" "), bera: "", bera_detail: "", bera_pentes: "", bera_recoupe: "",
    bera_niveau: "attente", bera_source: "", bera_url: m ? urlBera(m) : s.bera_externe?.url || URL_ALPES_NORD, bera_bulletin: "",
    bera_resume: "", meteo: s.meteo || "", niveau: "", commentaire: "", maj,
  };
  const phrases = [];

  if (!m && s.bera_externe?.niveau) {
    const n = Number(s.bera_externe.niveau);
    Object.assign(row, { bera: n, bera_source: "bulletin étranger", bera_niveau: n >= 4 ? "eleve" : n === 3 ? "moyen" : "ok", bera_resume: s.bera_externe.resume || "" });
    phrases.push(`Bulletin hors France : risque ${n}.`);
  } else if (!m) {
    row.bera_source = "massif non identifié";
    phrases.push(s.massif ? `Massif « ${s.massif} » hors BERA Météo-France : vérifier le bulletin local.` : "Massif non identifié : impossible de lire le BERA.");
  } else {
    massifsVus.set(m.id, m);
    const rb = await lireBulletin(m);
    if (!rb.ok) {
      row.bera_source = rb.pasDeBulletin ? "pas de bulletin" : "erreur";
      phrases.push(rb.pasDeBulletin ? `Pas de BERA en cours pour ${m.nom} (début de saison).` : `BERA ${m.nom} illisible : ${rb.erreur}`);
    } else {
      const b = rb.b;
      row.bera_bulletin = jour(b.validite || b.echeance);
      row.bera_detail = txtBandes(b.risque);
      row.bera_pentes = (b.orientations_critiques || []).join(" ") + (b.pente_commentaire ? ` (${b.pente_commentaire})` : "");
      const evals = joursEntre(debut, fin).map((d) => evalJour(s, b, d)).filter(Boolean);
      if (!evals.length) {
        row.bera_source = "à paraître";
        row.bera_resume = `Bulletin du ${row.bera_bulletin} : ${row.bera_detail}. Celui du ${debut} sortira la veille à 16 h.`;
        phrases.push(`BERA du jour de sortie pas encore paru (actuel : ${b.risque.maxi}).`);
      } else {
        const pire = evals.reduce((a, e) => (e.niv > a.niv || (e.niv === a.niv && RANG[e.niveau] > RANG[a.niveau]) ? e : a));
        Object.assign(row, { bera: pire.niv, bera_source: pire.source, bera_recoupe: pire.recoupe, bera_niveau: evals.reduce((a, e) => maxNiv(a, e.niveau), "ok") });
        if (pire.tendance) {
          phrases.push(`Tendance Météo-France pour le ${pire.d} : risque ${pire.niv} (${NIVEAUX[pire.niv]}), sans détail d'altitude ni d'orientation.`);
          if (b.risque_j2.commentaire) row.bera_resume = b.risque_j2.commentaire;
        } else {
          const alt = pire.altConnue ? ` (sortie ${row.alt})` : " (altitudes de la sortie inconnues : niveau maxi retenu)";
          let p = `BERA ${pire.niv} à l'altitude de la sortie${alt}`;
          if (pire.crit.length) {
            p += `, pentes critiques ${pire.crit.join("-")}`;
            if (pire.recoupe === "oui") p += ` : l'itinéraire (${pire.so.join("-")}) passe dedans`;
            else if (pire.recoupe === "inconnue") p += " : orientation de l'itinéraire inconnue, à vérifier";
            else p += ` : itinéraire hors de ces pentes`;
          }
          p += pire.raide ? ` ; pente jusqu'à ${pire.pente}°.` : ".";
          phrases.push(p);
          row.bera_resume = [b.resume && !/^Départs spontanés/i.test(b.resume) ? b.resume : "", b.declenchements_accidentels ? `Déclenchements skieurs : ${b.declenchements_accidentels}` : "", (b.situations_avalancheuses || []).join(", ")]
            .filter(Boolean).join(" · ").replace(/\s*\n\s*/g, " ").slice(0, 400);
        }
        if (row.bera_niveau === "eleve") phrases.push("Action : voir avec l'encadrant une variante hors pentes critiques ou un report.");
        else if (row.bera_niveau === "moyen") phrases.push("Action : vérifier le choix d'itinéraire avec l'encadrant.");
      }
    }
  }
  row.niveau = maxNiv(row.bera_niveau === "attente" ? "ok" : row.bera_niveau, s.niveau_meteo || "ok");
  row.commentaire = [...phrases, s.commentaire_meteo || ""].filter(Boolean).join(" ");
  conditions.push(row);
}

// Une ligne par massif suivi ou concerné
const bera = [];
for (const m of massifsVus.values()) {
  const rb = await lireBulletin(m);
  const base = { massif: m.nom, massif_id: m.id, url: urlBera(m), sorties: conditions.filter((c) => c.massif === m.nom).map((c) => c.id).join(" ") };
  if (!rb.ok) { bera.push({ ...base, statut: rb.pasDeBulletin ? "pas de bulletin" : "erreur", resume: rb.erreur }); continue; }
  const b = rb.b, r = b.risque;
  bera.push({
    ...base, statut: "ok", valide: jour(b.validite || b.echeance), emis: String(b.date_bulletin || "").replace("T", " ").slice(0, 16),
    maxi: r.maxi, par_altitude: txtBandes(r), seuil: r.altitude_seuil || "", pentes: (b.orientations_critiques || []).join(" "),
    pentes_commentaire: b.pente_commentaire || "", j2: b.risque_j2?.maxi || "", j2_date: jour(b.risque_j2?.date) || "",
    j2_commentaire: b.risque_j2?.commentaire || "", situations: (b.situations_avalancheuses || []).join(", "),
    resume: [r.commentaire, b.stabilite?.titre].filter(Boolean).join(" ").slice(0, 300),
  });
}

const colsC = ["id", "date", "massif", "alt", "orientations", "bera", "bera_detail", "bera_pentes", "bera_recoupe", "bera_niveau", "bera_source", "bera_url", "bera_bulletin", "bera_resume", "meteo", "niveau", "commentaire", "maj"];
const colsB = ["massif", "massif_id", "statut", "valide", "emis", "maxi", "par_altitude", "seuil", "pentes", "pentes_commentaire", "j2", "j2_date", "j2_commentaire", "situations", "resume", "url", "sorties"];
writeFileSync(join(sortieDir, "conditions.csv"), toCsv(colsC, conditions));
writeFileSync(join(sortieDir, "bera.csv"), toCsv(colsB, bera));
console.log(JSON.stringify({ sorties: conditions.length, massifs: bera.length, eleve: conditions.filter((c) => c.niveau === "eleve").map((c) => c.id), moyen: conditions.filter((c) => c.niveau === "moyen").map((c) => c.id) }));
