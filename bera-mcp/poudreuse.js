// Alerte poudreuse : grosse chute de neige avec peu de vent, vue par une majorité de modèles.
// Le jour J vise la matinée de ski : neige des 24 h qui précèdent 10 h (nuit comprise, contrairement à meteo_prevision).
import { lireModele, CATALOGUE } from "./modeles.js";
import { iso0, POINTS_MASSIFS } from "./meteo.js";
import { MASSIFS } from "./massifs.js";

// Massifs à environ 1 h 30 - 2 h d'Annecy
export const MASSIFS_ANNECY = [2, 4, 1, 3, 5, 6, 10, 7, 8];

export const SEUILS = {
  neige_cm: 20, // en 24 h, à l'altitude du point du massif
  vent_kmh: 30, // vent moyen vers 3000 m, du début de la chute à midi le jour J (la neige se transporte dès 25-30 km/h)
  pluie_mm: 2, // au-delà, la neige est mouillée ou croûtée
  accord: 0.6, // part des modèles qui voient au moins neige_cm
  modeles_min: 5,
};
const ECART_PLUIE_NEIGE = 300; // sous l'iso 0 °C, comme meteo.js
const HEURE_FIN = 10, HEURE_VENT = 12;

const mediane = (a) => {
  const v = [...a].sort((x, y) => x - y), n = v.length >> 1;
  return v.length ? (v.length % 2 ? v[n] : (v[n - 1] + v[n]) / 2) : null;
};
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

export const plusJours = (jour, n) => new Date(Date.parse(`${jour}T12:00Z`) + n * 86400e3).toISOString().slice(0, 10);
export const jourParis = (d = new Date()) => new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(d);

// Instant (en s) d'une heure de Paris
export function instantParis(jour, h) {
  const t = Date.parse(`${jour}T${String(h).padStart(2, "0")}:00Z`);
  const lue = Number(new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t)).find((x) => x.type === "hour").value);
  return (t - ((lue - h + 24) % 24) * 3600e3) / 1000;
}

// Un modèle, un point, un jour ; null si l'échéance n'est pas couverte en entier (un cumul tronqué passerait pour du sec)
export function resumeModele(H, heures, alt, jour) {
  const fin = instantParis(jour, HEURE_FIN), debut = fin - 24 * 3600, finVent = instantParis(jour, HEURE_VENT);
  let neige = 0, pluie = 0, n = 0;
  const vents = [];
  for (let i = 0; i < heures.length; i++) {
    const t = heures[i];
    if (t > debut && t <= finVent) {
      const v = H.wind_speed_700hPa?.[i];
      if (v != null) vents.push(v);
    }
    // La précipitation d'une heure couvre l'heure qui précède
    if (t <= debut || t > fin) continue;
    const p = H.precipitation?.[i], T2 = H.temperature_2m?.[i];
    if (p == null || T2 == null) return null;
    n++;
    const z = iso0(
      Object.fromEntries([850, 800, 700, 600].map((l) => [l, H[`temperature_${l}hPa`]?.[i]])),
      Object.fromEntries([850, 800, 700, 600].map((l) => [l, H[`geopotential_height_${l}hPa`]?.[i]]))
    ) ?? H.freezing_level_height?.[i];
    if (z != null ? alt >= z - ECART_PLUIE_NEIGE : T2 < 1) neige += p; // ~1 cm par mm
    else pluie += p;
  }
  if (n < 24) return null;
  const complet = vents.length === 24 + HEURE_VENT - HEURE_FIN;
  return { neige_cm: r1(neige), pluie_mm: r1(pluie), vent_kmh: complet ? Math.round(vents.reduce((s, x) => s + x, 0) / vents.length) : null };
}

// Avis d'un massif pour un jour, à partir des résumés par modèle
export function avis(resumes, S = SEUILS) {
  const v = resumes.filter(Boolean), vents = v.map((x) => x.vent_kmh).filter((x) => x != null);
  if (v.length < S.modeles_min || !vents.length) return { modeles: v.length, statut: "indetermine" };
  const neiges = v.map((x) => x.neige_cm);
  const d = {
    modeles: v.length,
    neige_cm: Math.round(mediane(neiges)),
    neige_min: Math.round(Math.min(...neiges)),
    neige_max: Math.round(Math.max(...neiges)),
    pour: neiges.filter((x) => x >= S.neige_cm).length,
    vent_kmh: Math.round(mediane(vents)),
    pluie_mm: r1(mediane(v.map((x) => x.pluie_mm))),
  };
  const neige = d.neige_cm >= S.neige_cm && d.pour / d.modeles >= S.accord;
  d.statut = !neige ? "non" : d.pluie_mm > S.pluie_mm ? "pluie" : d.vent_kmh > S.vent_kmh ? "vent" : "poudreuse";
  return d;
}

// Prévision des massifs pour les jours demandés : { massifs: [{ id, nom, alt, jours: [{ jour, ...avis }] }], erreurs }
export async function prevoir(jours, ids = MASSIFS_ANNECY, S = SEUILS) {
  const points = ids.map((id) => POINTS_MASSIFS[id]);
  const heures = [];
  for (let t = instantParis(jours[0], HEURE_FIN) - 23 * 3600; t <= instantParis(jours.at(-1), HEURE_VENT); t += 3600) heures.push(t);
  const erreurs = {};
  const lus = (await Promise.all(Object.keys(CATALOGUE).map((m) => lireModele(m, points, heures).catch((e) => void (erreurs[m] = e.message))))).filter(Boolean);
  if (!lus.length) throw new Error(`aucun modèle lisible (${Object.values(erreurs)[0]})`);
  return {
    erreurs,
    massifs: ids.map((id, k) => ({
      id,
      nom: MASSIFS.find((m) => m.id === id).nom,
      alt: points[k].alt,
      jours: jours.map((jour) => ({ jour, ...avis(lus.map((m) => m.points[k] && resumeModele(m.points[k], heures, points[k].alt, jour)), S) })),
    })),
  };
}

// --- Ne pas répéter ---
// etat : { alertes: { "<id>": { "<jour>": { neige_cm, le } } } }. Une même chute glisse souvent d'un jour d'un passage à l'autre :
// un jour voisin déjà annoncé compte comme la même alerte, sauf nette hausse. Une alerte retombée est signalée une fois.
const HAUSSE_CM = 15;
export function trier(massifs, etat, aujourdhui) {
  const alertes = {};
  for (const [id, js] of Object.entries(etat?.alertes ?? {})) {
    const g = Object.fromEntries(Object.entries(js).filter(([j]) => j >= plusJours(aujourdhui, -1)));
    if (Object.keys(g).length) alertes[id] = g;
  }
  const nouvelles = [], annulees = [];
  for (const m of massifs) {
    const deja = (alertes[m.id] ??= {});
    const avant = { ...deja };
    const bons = m.jours.filter((d) => d.statut === "poudreuse");
    for (const d of bons) {
      const voisins = [-1, 0, 1].map((n) => avant[plusJours(d.jour, n)]).filter(Boolean);
      const connu = voisins.length ? Math.max(...voisins.map((x) => x.neige_cm)) : null;
      if (connu == null || d.neige_cm >= connu + HAUSSE_CM) {
        nouvelles.push({ id: m.id, nom: m.nom, alt: m.alt, ...d, ...(connu != null && { avant_cm: connu }) });
        deja[d.jour] = { neige_cm: d.neige_cm, le: aujourdhui };
      } else deja[d.jour] ??= { neige_cm: connu, le: aujourdhui };
    }
    for (const j of Object.keys(avant)) {
      const d = m.jours.find((x) => x.jour === j);
      if (!d || d.statut === "indetermine" || bons.some((b) => Math.abs(Date.parse(b.jour) - Date.parse(j)) <= 86400e3)) continue;
      // Marge : un passage juste sous le seuil ne fait pas annuler puis réannoncer
      if (d.statut === "non" && d.neige_cm >= 0.7 * SEUILS.neige_cm) continue;
      if (d.statut === "vent" && d.vent_kmh <= SEUILS.vent_kmh + 5) continue;
      annulees.push({ id: m.id, nom: m.nom, ...d });
      delete deja[j];
    }
    if (!Object.keys(deja).length) delete alertes[m.id];
  }
  return { nouvelles, annulees, etat: { alertes } };
}
