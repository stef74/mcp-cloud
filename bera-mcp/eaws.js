// Bulletins avalanche de la Vallée d'Aoste (IT-23) et du Piémont (IT-21), publiés par AINEVA en CAAML v6.
// Licence CC BY 4.0 : https://bollettini-en.aineva.it/more/open-data (citer la source, signaler la mise en forme).
// On lit AINEVA et non static.avalanche.report : ce dernier exclut de sa licence les bulletins qu'il agrège.
import { norm } from "./massifs.js";
import { NIVEAUX } from "./bra.js";

// Mêmes fichiers sur les deux adresses d'AINEVA ; la première coupe parfois la connexion (vu le 2026-12-22)
const BASES = ["https://bollettini.aineva.it/albina_files", "https://bollettini-fr.aineva.it/albina_files"];
const PAGE = "https://bollettini-fr.aineva.it/bulletin";
const LICENCE = "CC BY 4.0";

export const REGIONS_IT = {
  aoste: { code: "IT-23", nom: "Vallée d'Aoste", producteur: "Région autonome Vallée d'Aoste" },
  piemont: { code: "IT-21", nom: "Piémont", producteur: "ARPA Piemonte" },
};

// Secteurs EAWS : [code, nom, nom italien]. Source gitlab.com/eaws/eaws-regions (CC0), libellés français retouchés.
// Ne pas utiliser les noms du JSON AINEVA : pour le Piémont, ils datent du découpage d'avant mars 2022
// et désignent d'autres vallées (IT-21-TO-01 y est nommé « Alpi Graie di confine », c'est Germanasca/Pellice).
export const SECTEURS = [
  ["IT-23-AO-01", "Saint-Pierre et Saint-Nicolas", "Saint-Pierre e Saint-Nicholas"],
  ["IT-23-AO-02", "Introd, Arvier et Aymavilles", "Introd, Arvier e Aymavilles"],
  ["IT-23-AO-03", "Quart et Nus", "Quart e Nus"],
  ["IT-23-AO-04", "Pollein et Saint-Marcel", "Pollein e Saint-Marcel"],
  ["IT-23-AO-05", "Basse Valtournenche, Châtillon", "Bassa Valtournenche - Chatillon"],
  ["IT-23-AO-06", "Haut des vallées de Gressoney et d'Ayas", "Testata Gressoney ed Ayas"],
  ["IT-23-AO-07", "Moyen val d'Ayas, Brusson", "Media Val d'Ayas-Brusson"],
  ["IT-23-AO-08", "Moyenne vallée du Lys", "Media Valle del Lys"],
  ["IT-23-AO-09", "Basses vallées de Gressoney et d'Ayas", "Bassa Valle di Gressoney ed Ayas"],
  ["IT-23-AO-10", "Champdepraz, Mont Avic", "Champdepraz Monte Avic"],
  ["IT-23-AO-11", "Vallée de Champorcher", "Valle di Champorcher"],
  ["IT-23-AO-12", "Vallée de Cogne", "Valle di Cogne"],
  ["IT-23-AO-13", "Valsavarenche", "Valsavaranche"],
  ["IT-23-AO-14", "Val Ferret", "Val Ferret"],
  ["IT-23-AO-15", "Vallée de La Thuile", "Val di La Thuile"],
  ["IT-23-AO-16", "Valgrisenche", "Valgrisenche"],
  ["IT-23-AO-17", "La Salle, Morgex", "La Salle Morgex"],
  ["IT-23-AO-18", "Grand-Saint-Bernard, Ollomont", "Gran San Bernardo Ollomont"],
  ["IT-23-AO-19", "Basse et moyenne Valpelline", "Bassa e Media Valpelline"],
  ["IT-23-AO-20", "Cervinia et haute Valpelline", "Cervinia e Alta Valpelline"],
  ["IT-23-AO-21", "Vallée de Rhêmes", "Val di Rhemes"],
  ["IT-23-AO-22", "Val Veny", "Val Veny"],
  ["IT-23-AO-23", "Haut du vallon de Saint-Barthélemy", "Testata Saint-Barthelemy"],
  ["IT-23-AO-24", "Valtournenche", "Valtournenche"],
  ["IT-23-AO-25", "Haut du val d'Ayas, Saint-Jacques", "Testata Val d'Ayas-Saint Jacques"],
  ["IT-23-AO-26", "Pontey, Clavalité", "Pontey-Clavalité"],
  ["IT-21-TO-01", "Vallées Germanasca et Pellice", "Valli Germanasca e Pellice"],
  ["IT-21-TO-02", "Vallées de Suse et du Chisone", "Valli Susa e Chisone"],
  ["IT-21-TO-03", "Hautes vallées de Suse et du Chisone", "Alte Valli Susa e Chisone"],
  ["IT-21-TO-04", "Alpes Grées", "Alpi Graie"],
  ["IT-21-TO-05", "Alpes Grées frontalières", "Alpi Graie di confine"],
  ["IT-21-CN-01", "Vallées du Monregalese", "Valli del Monregalese"],
  ["IT-21-CN-02", "Vallées Gesso et Vermenagna", "Valli Gesso e Vermenagna"],
  ["IT-21-CN-03", "Vallée Stura", "Valle Stura"],
  ["IT-21-CN-04", "Vallées Maira et Grana", "Valli Maira e Grana"],
  ["IT-21-CN-05", "Vallées Varaita et Pô", "Valli Varaita e Po"],
  ["IT-21-VB-01", "Alpes Pennines frontalières", "Alpi Pennine di Confine"],
  ["IT-21-VB-02", "Alpes Lépontines du Nord", "Alpi Lepontine Nord"],
  ["IT-21-VB-03", "Alpes Lépontines du Sud", "Alpi Lepontine Sud"],
  ["IT-21-VC-01", "Alpes Pennines", "Alpi Pennine"],
].map(([id, nom, nom_it]) => ({ id, nom, nom_it, region: id.startsWith("IT-23") ? "aoste" : "piemont" }));

const nomSecteur = (id) => SECTEURS.find((s) => s.id === id)?.nom || id;

// Un nom qui convient à plusieurs secteurs est refusé avec la liste : pas de choix au hasard.
export function trouverSecteur(q, region) {
  const k = norm(q);
  const tous = SECTEURS.filter((s) => !region || s.region === region);
  const cles = (s) => [s.id, s.nom, s.nom_it].map(norm);
  const exact = tous.filter((s) => cles(s).includes(k));
  const r = exact.length ? exact : k ? tous.filter((s) => cles(s).some((c) => c.includes(k))) : [];
  if (r.length === 1) return r[0];
  if (r.length) throw new Error(`« ${q} » correspond à plusieurs secteurs, précise : ${r.map((s) => `${s.nom} (${s.id})`).join(" ; ")}.`);
  throw new Error(`Secteur inconnu : « ${q} ». Secteurs : ${tous.map((s) => `${s.nom} (${s.id})`).join(" ; ")}.`);
}

const DANGER = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };
const PROBLEMES = {
  new_snow: "neige fraîche",
  wind_slab: "neige ventée (plaques à vent)",
  persistent_weak_layers: "sous-couche fragile persistante",
  wet_snow: "neige humide",
  gliding_snow: "avalanches de glissement",
  cornices: "corniches",
  favourable_situation: "situation favorable",
  no_distinct_avalanche_problem: "pas de problème typique",
};
const PERIODES = { all_day: null, earlier: "en début de journée", later: "plus tard dans la journée" };
const STABILITE = { good: "bonne", fair: "moyenne", poor: "faible", very_poor: "très faible" };
const FREQUENCE = { none: "aucun", few: "peu", some: "quelques", many: "nombreux" };
const TENDANCE = { decreasing: "-1", steady: "0", increasing: "1" };
const ORIENTATIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

const propre = (s) =>
  (s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim() || null;
const borne = (v) => (v === undefined || v === null || v === "" ? null : v === "treeline" ? "limite de la forêt" : `${v} m`);
function altitude(e) {
  const bas = borne(e?.lowerBound), haut = borne(e?.upperBound);
  return bas && haut ? `${bas} à ${haut}` : bas ? `> ${bas}` : haut ? `< ${haut}` : null;
}
const jourLocal = (d) => new Date(d).toLocaleDateString("fr-CA", { timeZone: "Europe/Rome" });

function risque(ratings) {
  const detail = (ratings || []).map((d) => ({ niveau: DANGER[d.mainValue] ?? null, altitude: altitude(d.elevation), periode: PERIODES[d.validTimePeriod] ?? null, _e: d.elevation, _p: d.validTimePeriod || "all_day" }));
  const ns = detail.map((d) => d.niveau).filter(Boolean);
  const r = { maxi: ns.length ? Math.max(...ns) : null, niveau1: null, evolution1: null, loc1: null, niveau2: null, evolution2: null, loc2: null, altitude_seuil: null };
  // Champs façon BERA (bas puis haut), remplis seulement s'ils disent exactement la même chose que le détail.
  const tri = (l) => [...l].sort((a, b) => (a._e?.lowerBound ? 1 : 0) - (b._e?.lowerBound ? 1 : 0));
  const jour = tri(detail.filter((d) => d._p === "all_day"));
  const tot = tri(detail.filter((d) => d._p === "earlier")), tard = tri(detail.filter((d) => d._p === "later"));
  const memes = tot.length === tard.length && tot.every((d, i) => d.altitude === tard[i].altitude);
  const [bandes, apres] = jour.length && !tot.length && !tard.length ? [jour, []] : !jour.length && memes ? [tot, tard] : [[], []];
  const seuil = bandes[1]?._e?.lowerBound;
  if (bandes.length === 1 || (bandes.length === 2 && seuil && seuil === bandes[0]._e?.upperBound)) {
    bandes.forEach((d, i) => {
      r[`niveau${i + 1}`] = d.niveau;
      r[`loc${i + 1}`] = d.altitude;
      if (apres[i] && apres[i].niveau !== d.niveau) r[`evolution${i + 1}`] = apres[i].niveau;
    });
    if (seuil) r.altitude_seuil = seuil === "treeline" ? "limite de la forêt" : seuil;
  }
  r.detail = detail.map(({ _e, _p, ...d }) => d);
  return r;
}

export function parseCAAML(b, region) {
  const jour = jourLocal(new Date(b.validTime.endTime).getTime() - 1);
  const pb = (b.avalancheProblems || []).map((p) => ({
    type: PROBLEMES[p.problemType] || p.problemType,
    orientations: ORIENTATIONS.filter((o) => (p.aspects || []).includes(o)),
    altitude: altitude(p.elevation),
    periode: PERIODES[p.validTimePeriod] ?? null,
    taille: p.avalancheSize ?? null,
    stabilite: STABILITE[p.snowpackStability] || null,
    frequence: FREQUENCE[p.frequency] || null,
  }));
  const ids = b.regions.map((r) => r.regionID);
  return {
    region: REGIONS_IT[region].nom,
    secteurs: ids.map((id) => ({ id, nom: nomSecteur(id) })),
    jour,
    date_bulletin: b.publicationTime,
    debut_validite: b.validTime.startTime,
    validite: b.validTime.endTime,
    perime: new Date(b.validTime.endTime) < new Date(),
    amendement: !!b.unscheduled,
    risque: risque(b.dangerRatings),
    orientations_critiques: ORIENTATIONS.filter((o) => pb.some((p) => p.orientations.includes(o))),
    situations_avalancheuses: [...new Set(pb.map((p) => p.type))],
    problemes: pb,
    resume: propre(b.avalancheActivity?.highlights),
    danger: propre(b.avalancheActivity?.comment),
    stabilite: { titre: null, texte: propre(b.snowpackStructure?.comment) },
    conseils: propre([b.travelAdvisory?.highlights, b.travelAdvisory?.comment].filter(Boolean).join("\n")),
    meteo: propre([b.weatherForecast?.highlights, b.weatherForecast?.comment].filter(Boolean).join("\n")),
    tendances: (b.tendency || []).map((t) => ({ date: t.validTime?.endTime ? jourLocal(new Date(t.validTime.endTime).getTime() - 1) : null, valeur: TENDANCE[t.tendencyType] ?? null, texte: propre(t.highlights) })),
    url: `${PAGE}/${jour}?region=${ids[0]}`,
    source: `${REGIONS_IT[region].producteur} / AINEVA, ${LICENCE}, mis en forme`,
  };
}

const cache = new Map(); // url -> {t, v}
export async function bulletinsItalie(region, date) {
  const { code, nom } = REGIONS_IT[region];
  if (date && !/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error("Date attendue au format AAAA-MM-JJ.");
  const url = date ? `${date}/${date}_${code}_fr_CAAMLv6.json` : `latest/${code}_fr_CAAMLv6.json`;
  const c = cache.get(url);
  let brut = c && Date.now() - c.t < 15 * 60 * 1000 ? c.v : null;
  if (!brut) {
    const lire = (base) => fetch(`${base}/${url}`, { headers: { accept: "application/json", "User-Agent": "bera-mcp/1.0" }, signal: AbortSignal.timeout(8000) });
    // La première adresse qui répond, trois essais
    const essai = () => Promise.any(BASES.map(lire)).catch((e) => { throw new Error(`Bulletin ${nom} : aucune réponse d'AINEVA (${e.errors?.[0]?.message || e.message})`); });
    const res = await essai().catch(essai).catch(essai);
    if (res.status === 404) throw new Error(`Pas de bulletin ${nom}${date ? ` pour le ${date} (pas encore publié, ou hors saison ; parution la veille vers 17 h)` : " (hors saison ?)"}.`);
    if (!res.ok) throw new Error(`Bulletin ${nom} : HTTP ${res.status}`);
    brut = (await res.json()).bulletins;
    if (!Array.isArray(brut)) throw new Error(`Bulletin ${nom} : format inattendu.`);
    cache.set(url, { t: Date.now(), v: brut });
  }
  return brut.map((b) => parseCAAML(b, region));
}

const heure = (d) => new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });
const txtRisque = (d) => `${d.altitude ? d.altitude + " : " : ""}${NIVEAUX[d.niveau] || "non estimé"}${d.periode ? ` (${d.periode})` : ""}`;
const entete = (b) => `Bulletin du ${b.jour}, émis le ${heure(b.date_bulletin)}, valable du ${heure(b.debut_validite)} au ${heure(b.validite)}${b.amendement ? " (mise à jour hors horaire habituel)" : ""}${b.perime ? "\n**ATTENTION : BULLETIN PÉRIMÉ**" : ""}`;
const fmtTend = { "-1": "baisse", 0: "stable", 1: "hausse" };

export function formatItalie(b, secteur) {
  const L = [`# Bulletin avalanche ${secteur.nom} (${secteur.id}, ${b.region})`, entete(b), "", `## Risque : ${NIVEAUX[b.risque.maxi] || "non estimé"}`];
  if (b.risque.detail.length > 1 || b.risque.detail[0]?.altitude) L.push(...b.risque.detail.map((d) => `- ${txtRisque(d)}`));
  if (b.orientations_critiques.length) L.push(`- Pentes les plus dangereuses : ${b.orientations_critiques.join(", ")}`);
  for (const p of b.problemes) {
    const d = [p.altitude, p.orientations.join(" "), p.periode, p.taille && `taille ${p.taille}`, p.stabilite && `stabilité ${p.stabilite}`, p.frequence && `endroits dangereux : ${p.frequence}`].filter(Boolean).join(", ");
    L.push(`- Problème : ${p.type}${d ? ` (${d})` : ""}`);
  }
  if (b.resume) L.push(`\n**Résumé** : ${b.resume}`);
  if (b.danger) L.push(`\n## Danger\n${b.danger}`);
  if (b.stabilite.texte) L.push(`\n## Manteau neigeux\n${b.stabilite.texte}`);
  if (b.conseils) L.push(`\n## Conseils\n${b.conseils}`);
  if (b.meteo) L.push(`\n## Météo\n${b.meteo}`);
  if (b.tendances.length) L.push(`\n## Tendance du risque\n` + b.tendances.map((t) => `- ${t.date || "?"} : ${fmtTend[t.valeur] || "?"}${t.texte ? ` — ${t.texte}` : ""}`).join("\n"));
  L.push(`\nSource : ${b.source}. ${b.url}`);
  return L.join("\n");
}

export function tableauItalie(bs) {
  const lignes = bs.map((b) => `| ${b.secteurs.map((s) => s.nom).join(" ; ")} | ${NIVEAUX[b.risque.maxi] || "?"} | ${b.risque.detail.map(txtRisque).join(" / ") || "-"} | ${b.orientations_critiques.join(" ") || "-"} | ${b.situations_avalancheuses.join(", ") || "-"} | ${b.resume?.replace(/\n/g, " ") || "-"} |`);
  return [`## ${bs[0].region}`, entete(bs[0]), "", "| Secteurs | Risque maxi | Par altitude | Pentes critiques | Problèmes | Résumé |", "|---|---|---|---|---|---|", ...lignes, "", `Source : ${bs[0].source}. ${PAGE}/${bs[0].jour}`].join("\n");
}
