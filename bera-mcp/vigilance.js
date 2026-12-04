// Vigilance météo Météo-France (API DPVigilance v1).
import { getMF } from "./api.js";

const API = "Vigilance";
export const PHENOMENES = { 1: "Vent violent", 2: "Pluie-inondation", 3: "Orages", 4: "Crues", 5: "Neige-verglas", 6: "Canicule", 7: "Grand froid", 8: "Avalanches", 9: "Vagues-submersion" };
export const COULEURS = { 1: "Vert", 2: "Jaune", 3: "Orange", 4: "Rouge" };
const ECHEANCES = { J: "Aujourd'hui", J1: "Demain" };

const heure = (iso) => new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export async function vigilance(departements) {
  const ds = departements.map((d) => String(d).padStart(2, "0").toUpperCase());
  const [carte, textes] = await Promise.all([
    getMF("/DPVigilance/v1/cartevigilance/encours", { ttlMin: 15, api: API }).then(JSON.parse),
    getMF("/DPVigilance/v1/textesvigilance/encours", { ttlMin: 15, api: API }).then(JSON.parse).catch(() => null),
  ]);
  const p = carte.product;
  const out = [`Vigilance Météo-France — mise à jour ${heure(p.update_time)}`];
  for (const per of p.periods) {
    out.push(`\n### ${ECHEANCES[per.echeance] || per.echeance} (${heure(per.begin_validity_time)} → ${heure(per.end_validity_time)})`);
    for (const d of ds) {
      const dom = per.timelaps.domain_ids.find((x) => x.domain_id === d);
      if (!dom) {
        out.push(`- **${d}** : pas de données`);
        continue;
      }
      const actifs = dom.phenomenon_items.filter((ph) => ph.phenomenon_max_color_id >= 2);
      if (!actifs.length) {
        out.push(`- **${d}** : Vert (pas de vigilance particulière)`);
        continue;
      }
      const det = actifs
        .sort((a, b) => b.phenomenon_max_color_id - a.phenomenon_max_color_id)
        .map((ph) => {
          const creneaux = ph.timelaps_items.filter((t) => t.color_id >= 2).map((t) => `${COULEURS[t.color_id]} ${heure(t.begin_time)}→${heure(t.end_time)}`);
          return `${PHENOMENES[ph.phenomenon_id] || ph.phenomenon_id} **${COULEURS[ph.phenomenon_max_color_id]}** (${creneaux.join(", ")})`;
        });
      out.push(`- **${d}** : ${det.join(" ; ")}`);
    }
  }
  // Bulletins rédigés : seulement pour les départements en orange ou rouge
  // (en jaune, Météo-France y recopie le plus souvent la situation générale d'une autre région).
  const forts = ds.filter((d) => p.periods.some((per) => per.timelaps.domain_ids.find((x) => x.domain_id === d)?.max_color_id >= 3));
  if (textes && forts.length) {
    const vus = new Set();
    for (const b of textes.product.text_bloc_items.filter((b) => forts.includes(b.domain_id) && b.bloc_items.length)) {
      const lignes = [];
      for (const it of b.bloc_items)
        for (const ti of it.text_items)
          for (const term of ti.term_items)
            for (const sub of term.subdivision_text || []) lignes.push(`${sub.bold_text ? `**${sub.bold_text}** ` : ""}${(sub.text || []).join(" ")}`);
      const txt = lignes.join("\n");
      if (!txt || vus.has(txt)) continue;
      vus.add(txt);
      out.push(`\n### Bulletin ${b.domain_name || b.domain_id}`, txt);
    }
  }
  return out.join("\n");
}
