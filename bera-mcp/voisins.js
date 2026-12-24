// Secteurs voisins (Valais, Chablais vaudois, Vallée d'Aoste) pour le classement du week-end : bulletins avalanche
// SLF (CC BY 4.0) et AINEVA (CC BY 4.0) ramenés aux champs du BERA, et neige au sol des stations IMIS suisses.
import { bulletinsItalie, parseCAAML } from "./eaws.js";

// secteurs : codes EAWS lus pour le massif (le plus dangereux l'emporte). route : minutes depuis Annecy (OSRM, 2026-12-22).
export const VOISINS = [
  { id: "CH-ILLIEZ", nom: "Val d'Illiez, Dents du Midi (Suisse)", pays: "suisse", secteurs: ["CH-1312"], lat: 46.16, lon: 6.9, alt: 2300, route: 130 },
  { id: "CH-TRIENT", nom: "Trient, Emosson (Suisse)", pays: "suisse", secteurs: ["CH-4111"], lat: 46.05, lon: 6.96, alt: 2500, route: 105 },
  { id: "CH-ENTREMONT", nom: "Entremont, Val Ferret suisse", pays: "suisse", secteurs: ["CH-4113"], lat: 45.9, lon: 7.17, alt: 2700, route: 150 },
  { id: "CH-BAGNES", nom: "Haut val de Bagnes (Suisse)", pays: "suisse", secteurs: ["CH-4116"], lat: 45.97, lon: 7.35, alt: 2900, route: 152 },
  { id: "CH-DIABLERETS", nom: "Diablerets, Villars (Suisse)", pays: "suisse", secteurs: ["CH-1114"], lat: 46.31, lon: 7.15, alt: 2400, route: 133 },
  { id: "IT-FERRET", nom: "Val Ferret et Val Veny (Aoste)", pays: "aoste", secteurs: ["IT-23-AO-14", "IT-23-AO-22"], lat: 45.84, lon: 6.98, alt: 2600, route: 96, tunnel: true },
  { id: "IT-THUILE", nom: "La Thuile (Aoste)", pays: "aoste", secteurs: ["IT-23-AO-15"], lat: 45.7, lon: 6.93, alt: 2600, route: 116, tunnel: true },
  { id: "IT-STBERNARD", nom: "Grand-Saint-Bernard, Ollomont (Aoste)", pays: "aoste", secteurs: ["IT-23-AO-18"], lat: 45.86, lon: 7.22, alt: 2600, route: 157, tunnel: true },
  { id: "IT-GRISENCHE", nom: "Valgrisenche (Aoste)", pays: "aoste", secteurs: ["IT-23-AO-16"], lat: 45.6, lon: 7.03, alt: 2800, route: 139, tunnel: true },
  { id: "IT-RHEMES", nom: "Vallée de Rhêmes (Aoste)", pays: "aoste", secteurs: ["IT-23-AO-21"], lat: 45.55, lon: 7.1, alt: 2900, route: 147, tunnel: true },
  { id: "IT-COGNE", nom: "Vallée de Cogne (Aoste)", pays: "aoste", secteurs: ["IT-23-AO-12"], lat: 45.58, lon: 7.33, alt: 2800, route: 141, tunnel: true },
];

const SLF = "https://aws.slf.ch/api/bulletin/caaml/fr/json";
const IMIS = "https://measurement-api.slf.ch/public/api/imis";
const NON_SKIEUR = ["avalanches de glissement", "situation favorable", "pas de problème typique"];

async function json(url, essais = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json", "User-Agent": "bera-mcp/1.0" }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= essais) throw e;
      await new Promise((f) => setTimeout(f, 1000 * i));
    }
  }
}

// ISO UTC -> « AAAA-MM-JJTHH:MM:SS » à l'heure de Paris, comme dans le BERA
const local = (d) => new Date(d).toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T");

// Bulletin CAAML déjà lu par parseCAAML -> champs du BERA utiles au classement.
// Les glissements spontanés visent toutes les orientations : les compter rendrait tout massif « critique partout ».
export function versBera(b) {
  const pb = b.problemes.filter((p) => !NON_SKIEUR.includes(p.type));
  const orientations = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].filter((o) => pb.some((p) => p.orientations.includes(o)));
  const alts = pb.map((p) => p.altitude?.match(/^(?:> )?(\d{3,4}) m/)?.[1]).filter(Boolean).map(Number);
  const suite = b.tendances.find((t) => t.valeur != null && t.date > b.jour) || null;
  return {
    date_bulletin: local(b.date_bulletin),
    validite: local(new Date(b.validite).getTime() - 1000), // Aoste finit à minuit : le jour suivant n'est pas couvert
    risque: { maxi: b.risque.maxi, niveau1: b.risque.niveau1, altitude_seuil: b.risque.altitude_seuil || (alts.length ? String(Math.min(...alts)) : null) },
    risque_j2: null,
    tendance: suite && { jour: suite.date, hausse: suite.valeur === "1" },
    orientations_critiques: orientations,
    situations_avalancheuses: b.situations_avalancheuses,
  };
}

// Plusieurs secteurs pour un massif : risque le plus fort, orientations réunies, validité la plus courte
export function reunir(bs) {
  const pire = bs.reduce((a, b) => ((b.risque.maxi ?? 9) > (a.risque.maxi ?? 9) ? b : a));
  return {
    ...pire,
    validite: bs.map((b) => b.validite).sort()[0],
    tendance: bs.find((b) => b.tendance?.hausse)?.tendance ?? pire.tendance,
    orientations_critiques: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].filter((o) => bs.some((b) => b.orientations_critiques.includes(o))),
  };
}

// Bulletins de tous les voisins : { id du massif : bulletin façon BERA, ou { erreur } }
export async function bulletinsVoisins() {
  const [ch, it] = await Promise.allSettled([
    // Même format CAAML v6 qu'AINEVA ; seules les régions, le risque et les problèmes sont repris
    json(SLF).then((j) => j.bulletins.map((b) => parseCAAML(b, "aoste"))),
    bulletinsItalie("aoste"),
  ]);
  const lus = { suisse: ch, aoste: it };
  return Object.fromEntries(VOISINS.map((v) => {
    const r = lus[v.pays];
    if (r.status === "rejected") return [v.id, { erreur: `bulletin avalanche ${v.pays === "suisse" ? "suisse" : "du Val d'Aoste"} illisible (${r.reason.message})` }];
    const bs = v.secteurs.map((s) => r.value.find((b) => b.secteurs.some((x) => x.id === s)));
    return [v.id, bs.every(Boolean) ? reunir(bs.map(versBera)) : { erreur: "secteur absent du bulletin avalanche" }];
  }));
}

// Neige au sol autour de chaque secteur suisse : médiane des stations IMIS à 12 km au plus, entre 1900 et 2700 m
export async function neigeSuisse() {
  const [st, mes] = await Promise.all([json(`${IMIS}/stations`), json(`${IMIS}/daily-snow`)]);
  const hs = new Map(mes.filter((m) => m.HS != null).map((m) => [m.station_code, m.HS]));
  return Object.fromEntries(VOISINS.filter((v) => v.pays === "suisse").map((v) => {
    const h = st.filter((s) => /^SNOW/.test(s.type) && hs.has(s.code) && s.elevation >= 1900 && s.elevation <= 2700
      && Math.hypot((s.lat - v.lat) * 111, (s.lon - v.lon) * 77) <= 12).map((s) => hs.get(s.code)).sort((a, b) => a - b);
    const n = h.length >> 1;
    return [v.id, h.length ? Math.round(h.length % 2 ? h[n] : (h[n - 1] + h[n]) / 2) : null];
  }));
}
export const SOURCES_VOISINS = "SLF (CC BY 4.0) ; Région autonome Vallée d'Aoste / AINEVA (CC BY 4.0)";
