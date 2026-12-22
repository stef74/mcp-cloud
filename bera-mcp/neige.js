// Neige réelle d'un massif : hauteurs mesurées par les stations Météo-France, croisées avec les
// sorties récentes de Skitour et camptocamp et avec le BERA. Aucun nom de pratiquant n'est renvoyé.
import { bulletin, conf, resolveMassif } from "./api.js";
import { choisirStations, series } from "./obs.js";
import { POINTS_MASSIFS } from "./meteo.js";
import { texte } from "./bulletins.js";

// Massif BERA -> massifs Skitour (st) et zones camptocamp (c2c). Le découpage diffère d'un site à
// l'autre : les sorties sont ensuite filtrées par distance au centre du massif BERA.
const CORRESP = {
  1: { st: [23, 24], c2c: [14411, 14404] },
  2: { st: [22], c2c: [14417] },
  3: { st: [25, 24], c2c: [14410, 14404] },
  4: { st: [20], c2c: [14399] },
  5: { st: [21], c2c: [14400] },
  6: { st: [17, 18], c2c: [14424, 14409] },
  7: { st: [11], c2c: [14401] },
  8: { st: [12], c2c: [14398] },
  9: { st: [19, 13, 14], c2c: [14406, 14407, 252522] },
  10: { st: [18], c2c: [14409] },
  11: { st: [15, 14], c2c: [14424, 252522] },
  12: { st: [13], c2c: [14407] },
  13: { st: [14], c2c: [252522] },
  14: { st: [10], c2c: [14459] },
  15: { st: [7, 9], c2c: [14403, 14408] },
  16: { st: [7], c2c: [14403] },
  17: { st: [6], c2c: [14432, 14433] },
  18: { st: [8], c2c: [14402] },
  19: { st: [7], c2c: [14403] },
  20: { st: [5], c2c: [14433] },
  21: { st: [5], c2c: [14433] },
  22: { st: [4, 5], c2c: [14466, 14433] },
  23: { st: [4], c2c: [14466] },
};
const RAYON_SORTIES_KM = 30;
const H = 3600e3;

// --- outils ---
const jourParis = (t) => new Date(t).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
export function midiParis(jour) {
  const utc = Date.parse(`${jour}T12:00:00Z`);
  const h = +new Date(utc).toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false });
  return utc - (h - 12) * H;
}
const jourMoins = (jour, n) => new Date(Date.parse(`${jour}T12:00:00Z`) - n * 24 * H).toISOString().slice(0, 10);
function km(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const mediane = (v) => {
  const t = [...v].sort((a, b) => a - b), m = t.length >> 1;
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};
const court = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s);

const cache = new Map();
async function json(url, headers = {}) {
  const c = cache.get(url);
  if (c && Date.now() - c.t < 15 * 60e3) return c.v;
  const res = await fetch(url, { headers: { "User-Agent": "bera-mcp/1.0 (neige ski)", ...headers }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const v = await res.json();
  cache.set(url, { t: Date.now(), v });
  return v;
}

// --- lecture des comptes rendus ---
// Skitour impose des rubriques : « Altitude de chaussage/déchaussage : … Conditions pour le ski : … »
export function rubriques(cond) {
  const t = texte(String(cond || "").replace(/\\n/g, " "));
  const prendre = (debut, fin) => t.match(new RegExp(`${debut}\\s*:\\s*(.*?)(?=${fin}|$)`, "i"))?.[1].trim() || "";
  return {
    chaussage: prendre("Altitude de chaussage\\/déchaussage", "Conditions pour le ski\\s*:|Conditions nivo"),
    ski: prendre("Conditions pour le ski", "Conditions nivo et activité"),
    nivo: prendre("Conditions nivo et activité avalancheuse", "$^"),
  };
}

// Altitude de chaussage : premier nombre plausible, sinon l'altitude du départ si « parking » / « voiture »
export function altChaussage(t, depart) {
  const n = [...t.matchAll(/(?<!\d)(\d{3,4})(?!\d|\s*(?:min|mn|h))/g)].map((m) => +m[1]).find((x) => x >= 500 && x <= 3200);
  if (n) return n;
  if (/portage|porter|déchauss|moitié/i.test(t)) return null;
  return depart && /parking|voiture|véhicule|départ/i.test(t) ? depart : null;
}

const MOTS = /avalanche|plaque|coul[ée]+e|purge|w(?:oum|hou?mp?f)|fissur|reptation|déclench|accu(?:s|mulation)/i;
// Phrases qui parlent d'avalanche, rendues telles quelles : au lecteur de juger (« rien vu » compris)
export function phrasesAvalanche(t, max = 220) {
  const p = texte(String(t || "").replace(/\\n/g, " ").replace(/<br\s*\/?>/gi, ". ")).split(/(?<=[.!?])\s*(?=\S)/).filter((x) => MOTS.test(x));
  return court(p.join(" ").replace(/(\. ?){2,}/g, ". ").trim(), max);
}

async function sortiesSkitour(ids, depuis, jours) {
  const cle = conf("SKITOUR_CLE");
  if (!cle) throw new Error("clé Skitour absente (variable SKITOUR_CLE)");
  const listes = await Promise.all(ids.map((m) => json(`https://skitour.fr/api/sorties?m=${m}&j=${jours + 1}&c=1&l=50`, { cle: cle.trim() })));
  return listes.flatMap((l) => {
    if (!Array.isArray(l)) throw new Error(`réponse inattendue : ${JSON.stringify(l).slice(0, 80)}`);
    return l;
  }).map((s) => {
    const r = rubriques(s.cond);
    const som = s.sommets?.[0];
    const p = som?.lat ? { lat: +som.lat, lon: +som.lng } : s.depart?.lat ? { lat: +s.depart.lat, lon: +s.depart.lng } : null;
    return {
      source: "Skitour", titre: texte(s.titre || ""), jour: jourParis(+s.date * 1000), point: p,
      alt_max: +som?.altitude || null, orientation: s.orientation === "T" ? "toutes" : s.orientation || null,
      note: +s.skiabilite || null,
      chaussage: altChaussage(r.chaussage, +s.depart?.altitude_dep || null),
      ski: court(r.ski, 200),
      avalanche: phrasesAvalanche(`${r.nivo}. ${s.recit || ""}`),
      lien: `https://skitour.fr/sorties/${s.id}`,
    };
  }).filter((s) => s.jour >= depuis);
}

const NOTE_C2C = { excellent: 5, good: 4, average: 3, poor: 2, awful: 1 };
const SIGNES = { danger_sign: "signes de danger", recent_avalanche: "avalanche récente", natural_avalanche: "départ spontané", accidental_avalanche: "départ provoqué" };
async function sortiesC2C(zones, depuis, fin, max) {
  const liste = await json(`https://api.camptocamp.org/outings?act=skitouring&a=${zones.join(",")}&date=${depuis},${fin}&limit=${max}&pl=fr`);
  return Promise.all(liste.documents.map(async ({ document_id: id }) => {
    const d = await json(`https://api.camptocamp.org/outings/${id}`);
    const l = d.locales.find((x) => x.lang === "fr") || d.locales[0] || {};
    let point = null;
    try {
      const [x, y] = JSON.parse(d.geometry.geom).coordinates;
      point = { lon: (x / 20037508.34) * 180, lat: (Math.atan(Math.exp((y / 20037508.34) * Math.PI)) * 360) / Math.PI - 90 };
    } catch { /* sortie sans position : gardée */ }
    const signes = (d.avalanche_signs || []).map((s) => SIGNES[s]).filter(Boolean).join(", ");
    return {
      source: "camptocamp", titre: [l.title_prefix, l.title].filter(Boolean).join(" : "), jour: d.date_end || d.date_start, point,
      alt_max: d.elevation_max || null, orientation: d.orientations?.join(" ") || null,
      note: NOTE_C2C[d.condition_rating] || null,
      chaussage: d.elevation_up_snow || d.elevation_down_snow || null,
      ski: court(texte(l.conditions || ""), 200),
      avalanche: [signes, court(texte(l.avalanches || ""), 180)].filter(Boolean).join(" : "),
      lien: `https://www.camptocamp.org/outings/${id}`,
    };
  }));
}

// --- neige mesurée ---
// Les capteurs ont des ratés (ex. 540 cm au milieu de 130) : on écarte ce qui s'éloigne de plus
// de 40 cm de la médiane des mesures voisines.
export function sansPics(serie) {
  return serie.filter(([, cm], i) => Math.abs(cm - mediane(serie.slice(Math.max(0, i - 5), i + 6).map((x) => x[1]))) <= 40);
}

// Hauteur (cm) à l'instant t, interpolée si le capteur est muet, sur un trou de 18 h au plus
export function hauteurA(serie, t) {
  let a = null, b = null;
  for (const m of serie) {
    if (m[0] <= t) a = m;
    else { b = m; break; }
  }
  if (!a || !b) {
    const m = a || b;
    return m && Math.abs(m[0] - t) <= 3 * H ? m[1] : null;
  }
  if (a[0] === t) return a[1];
  return b[0] - a[0] <= 18 * H ? Math.round(a[1] + ((t - a[0]) / (b[0] - a[0])) * (b[1] - a[1])) : null;
}

async function stationsNeige(p) {
  const { stations } = await choisirStations({ lat: p.lat, lon: p.lon, rayon_km: 50, altitude_min: 1000, max: 200 });
  const parId = await series(stations);
  const avec = stations
    .map((s) => ({ ...s, nivose: /NIVOSE/.test(s.nom), serie: sansPics((parId.get(s.id) || []).filter((r) => r.sss != null).map((r) => [Date.parse(r.validity_time), Math.round(r.sss * 100)])) }))
    .filter((s) => s.serie.length && Date.now() - s.serie.at(-1)[0] < 12 * H);
  const proches = avec.filter((s) => s.dist <= 25).slice(0, 5);
  const garde = new Set([...proches, ...avec.filter((s) => s.nivose).slice(0, 3)]);
  return avec.filter((s) => garde.has(s)).map((s) => {
    const [t, cm] = s.serie.at(-1);
    const ecart = (h) => { const a = hauteurA(s.serie, t - h * H); return a == null ? null : cm - a; };
    return { nom: s.nom, alt: s.alt, dist_km: Math.round(s.dist), nivose: s.nivose, heure: new Date(t).toISOString(), neige_cm: cm, d24: ecart(24), d72: ecart(72), d96: ecart(96), serie: s.serie };
  });
}

// Hauteur annoncée par le BERA à une altitude donnée (moyenne nord/sud, entre deux paliers seulement)
export function hauteurBera(hauteurs, alt) {
  const h = (hauteurs || []).filter((x) => x.nord_cm != null && x.sud_cm != null).sort((a, b) => a.altitude - b.altitude);
  for (let i = 1; i < h.length; i++) {
    const [a, b] = [h[i - 1], h[i]];
    if (alt < a.altitude || alt > b.altitude) continue;
    const k = (alt - a.altitude) / (b.altitude - a.altitude);
    const f = (c) => Math.round(a[c] + k * (b[c] - a[c]));
    return { nord: f("nord_cm"), sud: f("sud_cm") };
  }
  return null;
}

// Altitude de chaussage selon le BERA : la phrase du prévisionniste si elle existe (plus parlante),
// sinon la limite d'enneigement chiffrée, souvent bien plus basse que le vrai chaussage.
export function chaussageBera({ enneigement, qualite_neige }) {
  const phrases = String(qualite_neige?.texte || "").split(/\n|(?<=\.)\s/);
  const p = phrases.find((x) => /chausser|limites? skiables?/i.test(x) && /\d{3,4}\s*m\b/.test(x));
  if (p) {
    const alts = [...p.matchAll(/(?<!\d)(?:(\d{3,4})\s*\/\s*)?(\d{3,4})\s*m\b/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean).map(Number);
    return { min: Math.min(...alts), max: Math.max(...alts), phrase: `« ${p.trim()} »` };
  }
  const lim = [enneigement?.limite_nord, enneigement?.limite_sud].map(Number).filter((x) => x > 0);
  return lim.length ? { min: Math.min(...lim), max: Math.max(...lim), phrase: `neige au sol à partir de ${Math.min(...lim)} m.` } : null;
}

// --- croisement ---
export function croiser({ stations, sorties, enneigement, qualite_neige, depuis, aujourdhui, maintenant = Date.now() }) {
  // Station de référence : la plus proche à 1200 m ou plus (elles sont triées par distance)
  const ref = stations.find((s) => s.alt >= 1200) || null;
  const jours = [];
  for (let j = aujourdhui; j >= depuis; j = jourMoins(j, 1)) {
    const t = midiParis(j);
    const h = ref && t <= maintenant ? hauteurA(ref.serie, t) : null;
    const avant = ref && t <= maintenant ? hauteurA(ref.serie, midiParis(jourMoins(j, 1))) : null;
    const s = sorties.filter((x) => x.jour === j);
    const notes = s.map((x) => x.note).filter(Boolean);
    jours.push({ jour: j, neige_cm: h, gain24_cm: h != null && avant != null ? h - avant : null, sorties: s.length, note: notes.length ? Math.round((notes.reduce((a, b) => a + b, 0) / notes.length) * 10) / 10 : null });
  }
  for (const s of sorties) {
    const h = ref ? hauteurA(ref.serie, midiParis(s.jour)) : null;
    s.neige_depuis_cm = h != null ? ref.neige_cm - h : null;
  }
  const constats = [];
  if (!ref) constats.push("Aucune station avec hauteur de neige assez proche : pas de croisement possible avec les mesures.");
  const derniere = sorties[0];
  if (!derniere) constats.push(`Aucune sortie publiée depuis le ${fr(depuis)} : rien pour confirmer le terrain.`);
  else if (derniere.neige_depuis_cm >= 10)
    constats.push(`La neige a changé depuis les derniers comptes rendus : +${derniere.neige_depuis_cm} cm à la station ${ref.nom} (${ref.alt} m) depuis le ${fr(derniere.jour)} midi. Leurs notes de ski sont périmées, l'altitude de chaussage a pu baisser.`);
  else if (derniere.neige_depuis_cm != null) constats.push(`Pas de chute notable à la station ${ref.nom} depuis la dernière sortie (${fr(derniere.jour)}, ${signe(derniere.neige_depuis_cm)} cm) : les comptes rendus récents restent parlants, hors effet du vent.`);
  const releves = sorties.filter((s) => s.chaussage);
  const bera = chaussageBera({ enneigement, qualite_neige });
  if (releves.length) {
    const ch = releves.map((s) => s.chaussage);
    const med = Math.round(mediane(ch) / 10) * 10;
    const lo = Math.min(...ch), hi = Math.max(...ch);
    let c = `Chaussage relevé par les skieurs : ${lo === hi ? `${lo} m` : `${lo} à ${hi} m, médiane ${med} m`} (${releves.length} sortie${releves.length > 1 ? "s" : ""})`;
    if (bera) {
      c += ` ; BERA : ${bera.phrase}`;
      // Les skieurs partent d'un parking : seul un chaussage nettement plus haut que le BERA est parlant.
      if (ch.length < 3) c += " Trop peu de relevés pour conclure.";
      else if (med - bera.max >= 200) c += " Écart net : les skieurs chaussent plus haut (cela dépend aussi des parkings).";
      else if (med >= bera.min - 200) c += " Les deux concordent.";
      else c += " Les skieurs chaussent plus bas que ce qu'annonce le BERA.";
    } else c += ".";
    if (releves.every((s) => s.neige_depuis_cm == null || s.neige_depuis_cm >= 10)) c += " Relevés antérieurs à la dernière chute ou trop anciens pour le savoir.";
    constats.push(c);
  } else if (bera) constats.push(`Aucun chaussage relevé par les skieurs ; BERA : ${bera.phrase}`);
  for (const s of stations.filter((x) => x.dist_km <= 15)) {
    const b = hauteurBera(enneigement?.hauteurs, s.alt);
    if (!b) continue;
    const [lo, hi] = [Math.min(b.nord, b.sud), Math.max(b.nord, b.sud)];
    const marge = Math.max(15, hi * 0.25);
    if (s.neige_cm < lo - marge || s.neige_cm > hi + marge) constats.push(`${s.nom} (${s.alt} m) mesure ${s.neige_cm} cm, le BERA laisse attendre ${lo === hi ? lo : `${lo} à ${hi}`} cm à cette altitude (mesure en un point, parfois soufflé ou abrité).`);
  }
  return { reference: ref ? { nom: ref.nom, alt: ref.alt, dist_km: ref.dist_km } : null, jours, constats };
}

export async function neigeReelle(massif, { jours = 7, max = 15 } = {}) {
  const m = resolveMassif(massif);
  const corr = CORRESP[m.id], p = POINTS_MASSIFS[m.id];
  if (!corr || !p) throw new Error(`${m.nom} : outil disponible seulement pour les massifs des Alpes.`);
  const aujourdhui = jourParis(Date.now()), depuis = jourMoins(aujourdhui, jours);
  const [st, sk, cc, be] = await Promise.allSettled([stationsNeige(p), sortiesSkitour(corr.st, depuis, jours), sortiesC2C(corr.c2c, depuis, aujourdhui, 25), bulletin(m.id)]);
  const manques = [[st, "Stations Météo-France"], [sk, "Skitour"], [cc, "camptocamp"], [be, "BERA"]].filter(([r]) => r.status === "rejected").map(([r, n]) => `${n} : ${r.reason.message}`);
  if (manques.length === 4) throw new Error(manques.join(" ; "));
  const b = be.value?.b;
  const stations = st.value || [];
  const toutes = [...(sk.value || []), ...(cc.value || [])]
    .filter((s) => !s.point || km(p, s.point) <= RAYON_SORTIES_KM)
    .sort((a, c) => c.jour.localeCompare(a.jour));
  const x = croiser({ stations, sorties: toutes, enneigement: b?.enneigement, qualite_neige: b?.qualite_neige, depuis, aujourdhui });
  return {
    massif: m.nom, depuis, aujourdhui, manques, ...x,
    bera: b ? { validite: b.validite, enneigement: b.enneigement, qualite_neige: b.qualite_neige, neige_fraiche: b.neige_fraiche } : null,
    stations: stations.map(({ serie, ...s }) => s),
    total_sorties: toutes.length,
    sorties: toutes.slice(0, max).map(({ point, ...s }) => s),
  };
}

// --- mise en forme ---
const fr = (j) => new Date(`${j}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const signe = (n) => (n == null ? "–" : n > 0 ? `+${n}` : `${n}`);
const cell = (s) => String(s ?? "–").replace(/\|/g, "/").replace(/\s*\n\s*/g, " ") || "–";

export function formatNeige(r) {
  const o = [`# Neige réelle : ${r.massif}`, `Sorties du ${fr(r.depuis)} au ${fr(r.aujourdhui)}, mesures des 4 derniers jours.`];
  if (r.manques.length) o.push(`Sources manquantes : ${r.manques.join(" ; ")}`);
  o.push("", "## Ce que dit le croisement", ...r.constats.map((c) => `- ${c}`));
  if (r.stations.length) {
    o.push("", "## Neige mesurée", "| Station | Alt. | Distance | Au sol | 24 h | 72 h | 96 h |", "|---|---|---|---|---|---|---|");
    for (const s of r.stations) o.push(`| ${s.nom} | ${s.alt} m | ${s.dist_km} km | ${s.neige_cm} cm | ${signe(s.d24)} | ${signe(s.d72)} | ${signe(s.d96)} |`);
    if (!r.stations.some((s) => s.nivose && s.dist_km <= 20)) o.push("Pas de Nivôse à moins de 20 km du centre du massif : les plus proches sont données à titre indicatif.");
  }
  if (r.reference) {
    o.push("", `## Jour par jour (neige à la station ${r.reference.nom}, ${r.reference.alt} m, à midi)`, "| Jour | Au sol | Gain 24 h | Sorties | Note ski /5 |", "|---|---|---|---|---|");
    for (const j of r.jours) if (j.neige_cm != null || j.sorties) o.push(`| ${fr(j.jour)} | ${j.neige_cm != null ? j.neige_cm + " cm" : "–"} | ${signe(j.gain24_cm)} | ${j.sorties} | ${j.note ?? "–"} |`);
  }
  if (r.sorties.length) {
    o.push("", `## Sorties (${r.sorties.length}${r.total_sorties > r.sorties.length ? ` sur ${r.total_sorties}` : ""}, plus récentes d'abord)`, "| Jour | Sortie | Point haut | Orient. | Chaussage | Note | Neige tombée depuis | Ski | Avalanche |", "|---|---|---|---|---|---|---|---|---|");
    for (const s of r.sorties)
      o.push(`| ${fr(s.jour)} | [${cell(s.titre).replace(/[[\]]/g, "")}](${s.lien}) (${s.source}) | ${s.alt_max ? s.alt_max + " m" : "–"} | ${cell(s.orientation)} | ${s.chaussage ? s.chaussage + " m" : "–"} | ${s.note ?? "–"} | ${s.neige_depuis_cm != null ? signe(s.neige_depuis_cm) + " cm" : "–"} | ${cell(s.ski)} | ${cell(s.avalanche)} |`);
  }
  o.push("", "Variation de hauteur = neige fraîche moins tassement, donc un minimum de neige tombée. Textes des sorties : avis de pratiquants, pas des consignes. L'absence de signe d'avalanche ne prouve rien. Sources : Météo-France, skitour.fr, camptocamp.org (CC BY-SA).");
  return o.join("\n");
}
