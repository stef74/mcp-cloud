// Accès à l'API DPBRA de Météo-France (partagé par le serveur MCP et les scripts).
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { trouverMassif } from "./massifs.js";
import { parseBRA } from "./bra.js";

const HERE = dirname(fileURLToPath(import.meta.url));

// .env à côté du serveur, relu à chaque appel : une nouvelle clé est prise
// sans redémarrer le serveur MCP. L'environnement du processus reste prioritaire.
const envFile = join(HERE, ".env");
const ENV_INIT = { ...process.env };
export function conf(name) {
  if (ENV_INIT[name]) return ENV_INIT[name];
  if (!existsSync(envFile)) return undefined;
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === name && m[2]) return m[2].replace(/^["']|["']$/g, "");
  }
  return undefined;
}

const BASE = conf("METEOFRANCE_DPBRA_URL") || "https://public-api.meteofrance.fr/public/DPBRA/v1";
const TOKEN_URL = "https://portail-api.meteofrance.fr/token";

// Date d'expiration d'une clé API (JWT), ou null si inconnue
function expirationCle(key) {
  try {
    const exp = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).exp;
    return exp ? new Date(exp * 1000) : null;
  } catch {
    return null;
  }
}

let oauth = { token: null, exp: 0, appId: null };
let demande = null; // demande de jeton en cours
async function demanderJeton(appId) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${appId}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`Jeton OAuth Météo-France refusé (${res.status})`);
  const j = await res.json();
  oauth = { token: j.access_token, exp: Date.now() + ((j.expires_in || 3600) - 60) * 1000, appId };
}
async function authHeaders() {
  // 1. Application ID (OAuth2) : jetons renouvelés automatiquement, n'expire pas
  const appId = conf("METEOFRANCE_APPLICATION_ID");
  // 2. Clé API : expire à la date choisie à sa génération
  const key = conf("METEOFRANCE_API_KEY");
  if (!appId) {
    if (!key) {
      throw new Error(
        "Clé Météo-France absente. Sur https://portail-api.meteofrance.fr (API « Bulletins Neige et Avalanches » / DPBRA), " +
          `récupère l'Application ID et lance scripts/set-cle.sh (écrit METEOFRANCE_APPLICATION_ID dans ${envFile}).`
      );
    }
    const exp = expirationCle(key);
    if (exp && exp < new Date()) {
      throw new Error(
        `Clé Météo-France expirée depuis le ${exp.toISOString()}. Mets plutôt l'Application ID (n'expire pas) avec scripts/set-cle.sh.`
      );
    }
    return { apikey: key };
  }
  if (!oauth.token || Date.now() > oauth.exp || oauth.appId !== appId) {
    // Une seule demande à la fois : des appels parallèles s'annuleraient leurs jetons (401)
    demande ??= demanderJeton(appId).finally(() => (demande = null));
    await demande;
  }
  return { Authorization: `Bearer ${oauth.token}` };
}

// Appel générique aux API publiques Météo-France (observations, vigilance...).
// Décode selon le charset annoncé (la liste des stations est en ISO-8859-1).
const MF = "https://public-api.meteofrance.fr/public";
const cacheMF = new Map(); // url -> {t, body}
export async function getMF(path, { ttlMin = 15, api = "Météo-France" } = {}) {
  const url = `${MF}${path}`;
  const c = cacheMF.get(url);
  if (c && Date.now() - c.t < ttlMin * 60 * 1000) return c.body;
  const res = await fetch(url, { headers: { accept: "*/*", ...(await authHeaders()) } });
  if (res.status === 401 && oauth.token) oauth.token = null;
  if (res.status === 401 || res.status === 403)
    throw new Error(`Accès refusé (${res.status}) : l'application Météo-France doit être abonnée à l'API « ${api} » sur portail-api.meteofrance.fr.`);
  if (!res.ok) throw new Error(`API ${api} : HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const charset = (res.headers.get("content-type") || "").match(/charset=([\w-]+)/i)?.[1] || "utf-8";
  const body = new TextDecoder(charset.toLowerCase() === "iso-8859-1" ? "latin1" : charset).decode(await res.arrayBuffer());
  cacheMF.set(url, { t: Date.now(), body });
  return body;
}

const cache = new Map(); // url -> {t, body}
export async function get(path, accept = "*/*") {
  const url = `${BASE}${path}`;
  const c = cache.get(url);
  if (c && Date.now() - c.t < 15 * 60 * 1000) return c.body;
  const res = await fetch(url, { headers: { accept, ...(await authHeaders()) } });
  if (res.status === 401 && oauth.token) oauth.token = null; // jeton révoqué : on en redemandera un
  if (res.status === 401 || res.status === 403) throw new Error(`Accès refusé par l'API Météo-France (${res.status}) : vérifie la clé et l'abonnement à l'API DPBRA.`);
  if (res.status === 404) throw new Error("Pas de bulletin disponible pour ce massif (hors saison ?).");
  if (!res.ok) throw new Error(`API Météo-France : HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = await res.text();
  cache.set(url, { t: Date.now(), body });
  return body;
}

export function resolveMassif(q) {
  const m = trouverMassif(q);
  if (!m) throw new Error(`Massif inconnu : « ${q} ». Utilise bera_liste_massifs pour voir les noms et identifiants.`);
  return m;
}

export async function bulletin(q) {
  const m = resolveMassif(q);
  const xml = await get(`/massif/BRA?id-massif=${m.id}&format=xml`, "application/xml");
  const b = parseBRA(xml);
  b.massif = b.massif || m.nom;
  b.id = b.id || m.id;
  return { m, b, xml };
}
