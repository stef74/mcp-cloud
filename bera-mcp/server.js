#!/usr/bin/env node
// MCP BERA : bulletins d'estimation du risque d'avalanche de Météo-France (API publique DPBRA).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MASSIFS } from "./massifs.js";
import { formatBRA, NIVEAUX } from "./bra.js";
import { bulletin, resolveMassif } from "./api.js";
import { choisirStations, series, dernierRelevé6m, resumeStation, texteResume, tableauHoraire } from "./obs.js";
import { vigilance } from "./vigilance.js";
import { previsions, texteModeles, POINTS_MASSIFS } from "./meteo.js";
import { CATALOGUE } from "./modeles.js";
import { classement, formatFiabilite } from "./fiabilite.js";
import { bulletins, formatBulletins, ZONES } from "./bulletins.js";
import { REGIONS_IT, trouverSecteur, bulletinsItalie, formatItalie, tableauItalie } from "./eaws.js";
import { neigeReelle, formatNeige } from "./neige.js";

const ok = (t) => ({ content: [{ type: "text", text: t }] });
const ko = (e) => ({ content: [{ type: "text", text: `Erreur : ${e.message}` }], isError: true });

const server = new McpServer({ name: "bera", version: "1.0.0" });

server.registerTool(
  "bera_liste_massifs",
  {
    title: "Liste des massifs BERA",
    description: "Liste les massifs couverts par les BERA Météo-France avec leur identifiant, département et zone (alpes-nord, alpes-sud, pyrenees, corse).",
    inputSchema: { zone: z.enum(["alpes-nord", "alpes-sud", "pyrenees", "corse"]).optional().describe("Filtrer par zone") },
  },
  async ({ zone }) => ok(MASSIFS.filter((m) => !zone || m.zone === zone).map((m) => `${m.id}\t${m.nom}\t(${m.dept}, ${m.zone})`).join("\n"))
);

server.registerTool(
  "bera_bulletin",
  {
    title: "Bulletin d'avalanche d'un massif",
    description:
      "Récupère le BERA du jour d'un massif (Météo-France) : niveau de risque par altitude et son évolution, pentes critiques, départs spontanés et déclenchements, stabilité du manteau, qualité de la neige, enneigement, neige fraîche, météo (iso 0, limite pluie-neige, vent) et tendance.",
    inputSchema: {
      massif: z.union([z.string(), z.number()]).describe("Nom (ex. « Aravis », « Mont-Blanc », « Haute-Tarentaise ») ou identifiant numérique"),
      format: z.enum(["texte", "json", "xml"]).default("texte").describe("texte lisible (défaut), json structuré ou xml brut"),
    },
  },
  async ({ massif, format }) => {
    try {
      const { b, xml } = await bulletin(massif);
      if (format === "xml") return ok(xml);
      if (format === "json") return ok(JSON.stringify(b, null, 2));
      return ok(formatBRA(b));
    } catch (e) {
      return ko(e);
    }
  }
);

server.registerTool(
  "bera_comparer",
  {
    title: "Comparer le risque entre massifs",
    description: "Tableau comparatif rapide du risque d'avalanche sur plusieurs massifs (par défaut tous ceux des Alpes du Nord) : risque maxi, risque par altitude, évolution, pentes critiques, neige fraîche récente.",
    inputSchema: {
      massifs: z.array(z.union([z.string(), z.number()])).optional().describe("Noms ou identifiants ; omis = selon la zone"),
      zone: z.enum(["alpes-nord", "alpes-sud", "pyrenees", "corse"]).default("alpes-nord"),
    },
  },
  async ({ massifs, zone }) => {
    const cibles = massifs?.length ? massifs.map(resolveMassif) : MASSIFS.filter((m) => m.zone === zone);
    const rows = await Promise.all(
      cibles.map(async (m) => {
        try {
          const { b } = await bulletin(m.id);
          const r = b.risque;
          const alt = [r.niveau1 && `${r.loc1 || ""} ${r.niveau1}${r.evolution1 ? "→" + r.evolution1 : ""}`, r.niveau2 && `${r.loc2 || ""} ${r.niveau2}${r.evolution2 ? "→" + r.evolution2 : ""}`].filter(Boolean).join(" / ");
          const today = new Date().toISOString().slice(0, 10);
          const nf = b.neige_fraiche?.jours?.filter((j) => j.date > today).map((j) => j.maxi_cm ?? "?").join(" / ");
          return `| ${m.nom} | ${NIVEAUX[r.maxi] || "?"} | ${alt.trim() || "-"} | ${b.orientations_critiques.join(" ") || "-"} | ${nf || "-"} | ${(b.resume || "").replace(/\s*\n\s*/g, " · ").slice(0, 160)} |`;
        } catch (e) {
          return e.pasDeBulletin ? `| ${m.nom} | pas de BERA | ${e.message.slice(0, 90)} | | | |` : `| ${m.nom} | erreur | ${e.message.slice(0, 80)} | | | |`;
        }
      })
    );
    return ok(["| Massif | Risque maxi | Par altitude | Pentes critiques | Neige fraîche prévue (cm, maxi/jour) | Résumé |", "|---|---|---|---|---|---|", ...rows].join("\n"));
  }
);

// --- Bulletins italiens (AINEVA) ---
server.registerTool(
  "bera_italie",
  {
    title: "Bulletin d'avalanche Vallée d'Aoste et Piémont",
    description:
      "Bulletin d'avalanche officiel (AINEVA, en français) de la Vallée d'Aoste et du Piémont : risque par altitude, pentes critiques, problèmes avalancheux, manteau neigeux, tendance, lien source. Sans secteur : tableau comparatif de la région (ou des deux). Avec secteur : bulletin complet.",
    inputSchema: {
      secteur: z.string().optional().describe("Nom ou code EAWS, ex. « Val Veny », « Cogne », « Valgrisenche », « IT-21-TO-05 » ; omis = tableau de tous les secteurs"),
      region: z.enum(["aoste", "piemont"]).optional().describe("Limiter à une région"),
      date: z.string().optional().describe("Jour visé AAAA-MM-JJ ; omis = dernier bulletin publié (celui du lendemain paraît vers 17 h)"),
      format: z.enum(["texte", "json"]).default("texte"),
    },
  },
  async ({ secteur, region, date, format }) => {
    try {
      if (secteur) {
        const s = trouverSecteur(secteur, region);
        const b = (await bulletinsItalie(s.region, date)).find((x) => x.secteurs.some((y) => y.id === s.id));
        if (!b) throw new Error(`Le bulletin publié ne couvre pas le secteur ${s.nom} (${s.id}).`);
        b.url = b.url.replace(/region=.*/, `region=${s.id}`);
        return ok(format === "json" ? JSON.stringify({ massif: s.nom, id: s.id, ...b }, null, 2) : formatItalie(b, s));
      }
      const regions = region ? [region] : Object.keys(REGIONS_IT);
      const res = await Promise.allSettled(regions.map((r) => bulletinsItalie(r, date)));
      if (res.every((r) => r.status === "rejected")) throw new Error(res.map((r) => r.reason.message).join(" "));
      if (format === "json") return ok(JSON.stringify(res.map((r, i) => (r.status === "fulfilled" ? r.value : { region: REGIONS_IT[regions[i]].nom, erreur: r.reason.message })).flat(), null, 2));
      return ok(res.map((r, i) => (r.status === "rejected" ? `## ${REGIONS_IT[regions[i]].nom}\nErreur : ${r.reason.message}` : r.value.length ? tableauItalie(r.value) : `## ${REGIONS_IT[regions[i]].nom}\nBulletin vide.`)).join("\n\n"));
    } catch (e) {
      return ko(e);
    }
  }
);

// --- Observations des stations Météo-France ---
const critereStations = {
  stations: z.array(z.string()).optional().describe("Identifiants (8 chiffres) ou morceaux de nom, ex. « Aiguilles Rouges », « Couvercle », « Mont Arbois »"),
  departements: z.array(z.string()).optional().describe("Départements, ex. [\"74\", \"73\"]"),
  lat: z.number().optional().describe("Latitude d'un point (avec lon) : stations les plus proches"),
  lon: z.number().optional(),
  rayon_km: z.number().optional().describe("Rayon autour de lat/lon (défaut 20 km)"),
  altitude_min: z.number().optional().describe("Altitude minimale de la station en mètres"),
  nivose: z.boolean().optional().describe("Seulement les stations Nivôse (stations automatiques d'altitude du réseau nivologique)"),
};

server.registerTool(
  "meteo_stations",
  {
    title: "Chercher des stations d'observation",
    description:
      "Cherche des stations d'observation Météo-France (dont Nivôse et stations des domaines skiables) par nom, département, distance d'un point ou altitude. Renvoie identifiant, nom, altitude et coordonnées.",
    inputSchema: { ...critereStations, max: z.number().default(30) },
  },
  async (a) => {
    try {
      const { stations, total } = await choisirStations(a);
      if (!stations.length) return ok("Aucune station ne correspond.");
      return ok(
        [`${total} station(s)${total > stations.length ? `, ${stations.length} affichées` : ""}`, "| Id | Nom | Alt. | Lat | Lon | Dist. |", "|---|---|---|---|---|---|",
          ...stations.map((s) => `| ${s.id} | ${s.nom} | ${s.alt} m | ${s.lat} | ${s.lon} | ${s.dist != null ? Math.round(s.dist) + " km" : ""} |`)].join("\n")
      );
    } catch (e) {
      return ko(e);
    }
  }
);

server.registerTool(
  "meteo_observations",
  {
    title: "Observations des stations",
    description:
      "Mesures réelles des stations Météo-France (pas une prévision) : dernière observation (température, vent, rafales, humidité, hauteur de neige) et bilan sur les N dernières heures (T mini/maxi, rafale maxi, précipitations, évolution de la hauteur de neige, donc neige fraîche ou tassement). Historique horaire jusqu'à environ 5 jours. Sans critère, prend les stations de Haute-Savoie au-dessus de 1500 m.",
    inputSchema: {
      ...critereStations,
      heures: z.number().min(1).max(120).default(24).describe("Fenêtre du bilan, en heures (1 à 120)"),
      detail_horaire: z.boolean().default(false).describe("Ajoute le tableau heure par heure (limité à 3 stations)"),
      max: z.number().default(12).describe("Nombre maximum de stations"),
      format: z.enum(["texte", "json"]).default("texte"),
    },
  },
  async (a) => {
    try {
      const crit = a.stations?.length || a.departements?.length || a.lat != null ? a : { ...a, departements: ["74"], altitude_min: a.altitude_min ?? 1500 };
      const { stations, total } = await choisirStations({ ...crit, max: a.max });
      if (!stations.length) return ok("Aucune station ne correspond. Utilise meteo_stations pour chercher.");
      const parId = await series(stations);
      const derniers = stations.length <= 8 ? await Promise.all(stations.map((s) => dernierRelevé6m(s.id).catch(() => null))) : [];
      const res = stations.map((s, i) => resumeStation(s, parId.get(s.id) || [], derniers[i], a.heures));
      if (a.format === "json") return ok(JSON.stringify(res, null, 2));
      const parts = [
        `Observations Météo-France (mesures, heure de Paris) — ${stations.length}${total > stations.length ? ` / ${total}` : ""} station(s), bilan sur ${a.heures} h`,
        ...res.map(texteResume),
      ];
      if (a.detail_horaire) for (const s of stations.slice(0, 3)) parts.push("", tableauHoraire(s, parId.get(s.id) || [], a.heures));
      return ok(parts.join("\n\n"));
    } catch (e) {
      return ko(e);
    }
  }
);

// --- Vigilance ---
server.registerTool(
  "meteo_vigilance",
  {
    title: "Vigilance météo",
    description:
      "Vigilance Météo-France en cours pour aujourd'hui et demain, par département : vent violent, pluie-inondation, orages, crues, neige-verglas, canicule, grand froid, avalanches, vagues-submersion, avec les créneaux horaires et le bulletin départemental quand il existe.",
    inputSchema: { departements: z.array(z.string()).default(["74", "73"]).describe("Départements, ex. [\"74\", \"73\", \"38\"]") },
  },
  async ({ departements }) => {
    try {
      return ok(await vigilance(departements));
    } catch (e) {
      return ko(e);
    }
  }
);

// --- Prévisions ---
server.registerTool(
  "meteo_prevision",
  {
    title: "Prévision météo montagne",
    description:
      "Prévision par jour (créneau 6 h-18 h, heure de Paris) pour des massifs BERA (Alpes du Nord, Alpes du Sud, Pyrénées) ou des points précis : ciel, précipitations, neige, vent en crête, rafales, iso 0 °C, limite pluie-neige, températures, plus un niveau indicatif (ok / moyen / eleve) et une ligne prête pour la routine. Un seul appel groupé, résultat gardé 3 h en cache : appelle-le une fois avec tous les massifs et tous les jours au lieu d'un appel par sortie. Avec comparer=true, AROME, ICON et ECMWF côte à côte dans la même réponse, avec leurs écarts et le niveau le plus pessimiste. Limite pluie-neige = iso 0 °C - 300 m, ordre de grandeur. Source Open-Meteo (choix automatique du modèle sans comparer : ICON dans les Alpes, AROME dans les Pyrénées), secours : mêmes modèles lus dans les fichiers publics d'Open-Meteo sur AWS, puis MET Norway. Avec modeles=[\"tous\"], jusqu'à 19 modèles lus directement dans ces fichiers, sans quota : médiane, étendue et nombre de modèles qui voient de la neige, utile pour juger la fiabilité, surtout au-delà de 3 jours.",
    inputSchema: {
      massifs: z.array(z.union([z.string(), z.number()])).optional().describe("Noms ou identifiants BERA (hors Corse)"),
      points: z.array(z.object({ nom: z.string(), lat: z.number(), lon: z.number(), alt: z.number().describe("Altitude en m (crête visée)") })).optional().describe("Points précis, ex. hors France"),
      jours: z.array(z.string()).optional().describe("Dates AAAA-MM-JJ ; omis = aujourd'hui à J+4"),
      comparer: z.boolean().default(false).describe("Compare AROME, ICON et ECMWF (un seul appel) ; AROME s'arrête vers J+3"),
      modeles: z.array(z.enum(["tous", ...Object.keys(CATALOGUE)])).optional().describe("Modèles à lire sans passer par l'API : [\"tous\"] ou une liste ; remplace comparer. Fins (1 à 2,5 km, 1 à 5 jours) : arome à harmonie ; moyens et mondiaux (jusqu'à 15 jours) : icon_eu à jma"),
      format: z.enum(["texte", "json"]).default("texte"),
    },
  },
  async ({ massifs, points, jours, comparer, modeles, format }) => {
    try {
      const pts = [
        ...(massifs || []).map((q) => {
          const m = resolveMassif(q);
          const p = POINTS_MASSIFS[m.id];
          if (!p) throw new Error(`Pas de point météo pour le massif ${m.nom} : passe-le dans « points ».`);
          return { nom: m.nom, ...p };
        }),
        ...(points || []),
      ];
      if (!pts.length) return ok("Indique au moins un massif ou un point.");
      const js = jours?.length ? [...jours].sort() : Array.from({ length: 5 }, (_, i) => new Date(Date.now() + i * 864e5).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" }));
      const r = await previsions(pts, js, { comparer, modeles: modeles?.includes("tous") ? Object.keys(CATALOGUE) : modeles });
      if (format === "json") return ok(JSON.stringify(r, null, 2));
      if (modeles?.length) return ok(texteModeles(r));
      const lignes = [`Source : ${r.source}${r.cache ? " (cache)" : ""}${r.erreur_open_meteo ? ` — Open-Meteo indisponible : ${r.erreur_open_meteo.slice(0, 80)}` : ""}`];
      if (comparer) {
        if (r.source.startsWith("MET")) lignes.push("Comparaison impossible : un seul modèle disponible.");
        lignes.push("", "| Lieu | Jour | Modèle | Niveau | Météo (6 h-18 h) |", "|---|---|---|---|---|");
        for (const p of r.points)
          for (const d of p.jours) {
            const lieu = `${p.nom} (${p.alt} m) | ${d.jour}`;
            for (const [m, x] of Object.entries(d.modeles)) lignes.push(`| ${lieu} | ${m} | ${x.niveau_meteo ?? "-"} | ${x.meteo} |`);
            const s = d.synthese;
            if (s.modeles > 1) lignes.push(`| ${lieu} | **Synthèse** | **${s.niveau_meteo}** | ${s.ecarts.length ? "écarts : " + s.ecarts.join(", ") : "modèles d'accord"} |`);
          }
        return ok(lignes.join("\n"));
      }
      lignes.push("", "| Lieu | Jour | Niveau | Météo (6 h-18 h) |", "|---|---|---|---|");
      for (const p of r.points) for (const d of p.jours) lignes.push(`| ${p.nom} (${p.alt} m) | ${d.jour} | ${d.niveau_meteo ?? "-"} | ${d.meteo} |`);
      return ok(lignes.join("\n"));
    } catch (e) {
      return ko(e);
    }
  }
);

// --- Fiabilité des modèles ---
server.registerTool(
  "meteo_fiabilite",
  {
    title: "Quel modèle météo croire",
    description:
      "Classement des 19 modèles météo selon leur écart aux mesures des stations (température, précipitations, rafales), par massif, recalculé chaque jour sur les derniers mois. À utiliser pour « quel modèle croire », ou avant meteo_prevision quand les modèles se contredisent. Sans massif : tableau de toutes les zones et de tous les massifs.",
    inputSchema: {
      massif: z.union([z.string(), z.number()]).optional().describe("Nom ou identifiant BERA, ex. « Aravis »"),
      echeance: z.union([z.literal(1), z.literal(3)]).default(1).describe("1 = prévision pour le lendemain, 3 = à trois jours"),
      format: z.enum(["texte", "json"]).default("texte"),
    },
  },
  async ({ massif, echeance, format }) => {
    try {
      const c = await classement();
      return ok(format === "json" ? JSON.stringify(c.horizons[echeance], null, 1) : formatFiabilite(c, { massif, echeance }));
    } catch (e) {
      return ko(e);
    }
  }
);

// --- Bulletins rédigés ---
server.registerTool(
  "meteo_bulletins_texte",
  {
    title: "Bulletins météo ski rédigés",
    description:
      "Derniers bulletins météo neige rédigés par le prévisionniste de Skipass (environ deux par semaine en saison) : titre, date, accroche et lien, plus un court extrait pour une zone. Ne renvoie pas l'article : donner le lien pour la lecture complète. Résultat gardé 3 h en cache.",
    inputSchema: {
      zone: z.enum(Object.keys(ZONES)).default("alpes-nord").describe("Zone de l'extrait ; la liste des bulletins est commune à toutes"),
      max: z.number().int().min(1).max(15).default(5).describe("Nombre de bulletins listés"),
      format: z.enum(["texte", "json"]).default("texte"),
    },
  },
  async ({ zone, max, format }) => {
    try {
      const r = await bulletins({ zone, max });
      return ok(format === "json" ? JSON.stringify(r, null, 2) : formatBulletins(r));
    } catch (e) {
      return ko(e);
    }
  }
);

// --- Neige réelle : mesures x sorties ---
server.registerTool(
  "neige_reelle",
  {
    title: "Neige réelle d'un massif",
    description:
      "Croise, pour un massif des Alpes, la neige mesurée (stations proches et Nivôse), les sorties récentes de Skitour et camptocamp (altitude de chaussage, note du ski, signes d'avalanche) et l'enneigement du BERA. Signale les écarts : neige tombée depuis chaque sortie, chaussage des skieurs plus haut que la limite du BERA, hauteur mesurée loin de celle annoncée. À utiliser pour « où en est la neige », « on chausse à quelle altitude ». Ne remplace pas le BERA.",
    inputSchema: {
      massif: z.union([z.string(), z.number()]).describe("Nom ou identifiant BERA, ex. « Aravis », « Beaufortain » (Alpes seulement)"),
      jours: z.number().int().min(1).max(21).default(7).describe("Ancienneté maximale des sorties, en jours ; les mesures horaires ne remontent qu'à 4 jours environ"),
      max: z.number().int().min(1).max(40).default(15).describe("Nombre de sorties détaillées"),
      format: z.enum(["texte", "json"]).default("texte"),
    },
  },
  async ({ massif, jours, max, format }) => {
    try {
      const r = await neigeReelle(massif, { jours, max });
      return ok(format === "json" ? JSON.stringify(r, null, 2) : formatNeige(r));
    } catch (e) {
      return ko(e);
    }
  }
);

await server.connect(new StdioServerTransport());
