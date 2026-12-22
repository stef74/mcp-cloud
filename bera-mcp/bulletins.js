// Derniers bulletins météo rédigés de Skipass : titre, date, accroche publiée par le site et lien.
// On ne lit que les pages de liste, jamais l'article. robots.txt vérifié le 2026-12-22 (/news/ et /meteo/ autorisés).
// wepowder n'est pas ajouté : le site bloque les accès automatisés (défi Cloudflare, HTTP 403).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = "https://www.skipass.com";
const LISTE = "/news/_bulletin-neige/";
const UA = "bera-mcp/1.0 (bulletins ski)";
const TTL_MS = 3 * 3600 * 1000; // environ deux bulletins par semaine : 3 h suffisent
const DIR = join(tmpdir(), "bera-mcp-bulletins");
const EXTRAIT_MAX = 250;

export const ZONES = {
  "alpes-nord": "alpes-du-nord",
  "alpes-sud": "alpes-du-sud",
  "pyrenees-ouest": "pyrenees",
  "pyrenees-est": "pyrenees-est",
  jura: "jura",
  vosges: "vosges",
};

// --- texte ---
const DIACRITIQUES = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", cedil: "\u0327", tilde: "\u0303" };
const NOMMEES = { nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", hellip: "…", ndash: "–", mdash: "—", deg: "°", oelig: "œ", euro: "€", amp: "&" };
export function texte(html) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (tout, e) => {
      if (e[0] === "#") {
        const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : tout;
      }
      const m = e.match(/^([a-z])(acute|grave|circ|uml|cedil|tilde)$/i);
      return m ? (m[1] + DIACRITIQUES[m[2].toLowerCase()]).normalize("NFC") : NOMMEES[e] ?? tout;
    })
    .replace(/\s+/g, " ")
    .trim();
}

const MOIS = ["janv", "févr", "mars", "avr", "mai", "juin", "juil", "août", "sept", "oct", "nov", "déc"];
// « 21 déc. » (année en cours) ou « 17 févr. 25 » → AAAA-MM-JJ ; null si le format change
export function dateISO(s, maintenant = new Date()) {
  const m = s.match(/^(\d{1,2})(?:er)?\s+([a-zéû]+)\.?(?:\s+(\d{2}|\d{4}))?$/i);
  const mois = m ? MOIS.findIndex((x) => m[2].toLowerCase().startsWith(x)) : -1;
  if (mois < 0) return null;
  const iso = (a) => `${a}-${String(mois + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (m[3]) return iso(m[3].length === 2 ? `20${m[3]}` : m[3]);
  const auj = maintenant.toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
  const an = +auj.slice(0, 4);
  return iso(an) > auj ? iso(an - 1) : iso(an);
}

const lien = (href) => new URL(href, BASE).href;

export function lireListe(html, maintenant) {
  const champ = (bloc, nom) => texte(bloc.match(new RegExp(`class="teaser-${nom}"\\s*>([\\s\\S]*?)</span>`))?.[1] || "");
  return [...html.matchAll(/<a\s+href="(\/news\/[^"]+\.html)"[^>]*class="teaser-item[^>]*>([\s\S]*?)<\/a>/g)]
    .map(([, href, bloc]) => {
      const d = champ(bloc, "dateline");
      return { titre: champ(bloc, "title"), date: dateISO(d, maintenant) || d || null, resume: champ(bloc, "intro"), lien: lien(href) };
    })
    .filter((b) => b.titre);
}

export function lireZone(html) {
  const m = html.match(/<h3[^>]*>\s*<a\s+href="(\/news\/[^"]+)"[^>]*>(\s*Bulletin météo[\s\S]*?)<\/a>\s*<\/h3>([\s\S]*?)lire le bulletin complet/);
  if (!m) return null;
  const t = texte(m[3].match(/<div class="hidden-phone">([\s\S]*?)<\/div>/)?.[1] || "");
  return { titre: texte(m[2]), extrait: t.length > EXTRAIT_MAX ? t.slice(0, EXTRAIT_MAX).replace(/\s+\S*$/, "") + "…" : t, lien: lien(m[1]) };
}

// --- accès avec cache disque ; une copie périmée sert de secours si le site ne répond pas ---
async function lire(cle, chemin, extraire) {
  const f = join(DIR, `${cle}.json`);
  let c = null;
  try {
    c = JSON.parse(readFileSync(f, "utf8"));
  } catch {}
  if (c && Date.now() - c.t < TTL_MS) return { ...c, etat: "cache" };
  try {
    const res = await fetch(BASE + chemin, { headers: { "User-Agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const v = extraire(await res.text());
    if (!v || v.length === 0) throw new Error("page illisible, sa structure a peut-être changé");
    const n = { t: Date.now(), v };
    mkdirSync(DIR, { recursive: true });
    writeFileSync(f, JSON.stringify(n));
    return { ...n, etat: "direct" };
  } catch (e) {
    if (c) return { ...c, etat: "perime", erreur: e.message };
    throw new Error(`Skipass (${chemin}) : ${e.message}`);
  }
}

export async function bulletins({ zone = "alpes-nord", max = 5 } = {}) {
  const [liste, z] = await Promise.all([
    lire("liste", LISTE, lireListe),
    lire(`zone-${zone}`, `/meteo/${ZONES[zone]}/`, lireZone).catch((e) => ({ v: null, erreur: e.message })),
  ]);
  return {
    source: "Skipass",
    lu_le: new Date(liste.t).toISOString(),
    etat: liste.etat,
    ...(liste.erreur && { erreur: liste.erreur }),
    zone: { nom: zone, ...z.v, ...(z.erreur && { erreur: z.erreur }) },
    bulletins: liste.v.slice(0, max),
  };
}

export function formatBulletins(r) {
  const lu = new Date(r.lu_le).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
  const l = [`Source : ${r.source}, lu le ${lu}${r.erreur ? ` (copie ancienne, site indisponible : ${r.erreur})` : ""}`, ""];
  if (r.zone.titre) l.push(`${r.zone.titre}${r.zone.erreur ? " (copie ancienne)" : ""}`, `Extrait : ${r.zone.extrait || "-"}`, r.zone.lien, "");
  else l.push(`Extrait ${r.zone.nom} indisponible : ${r.zone.erreur}`, "");
  l.push("Derniers bulletins :", ...r.bulletins.map((b) => `- ${b.date ?? "?"} | ${b.titre}${b.resume ? ` | ${b.resume}` : ""} | ${b.lien}`));
  return l.join("\n");
}
