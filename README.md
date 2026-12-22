# mcp-cloud

Serveurs MCP montagne pour les sessions cloud de Claude Code (claude.ai/code) :

| Serveur | Source | Clé |
|---|---|---|
| `bera` | `bera-mcp/` : BERA, observations des stations (Nivôse), vigilance Météo-France, bulletins avalanche Vallée d'Aoste et Piémont `bera_italie` (AINEVA, CC BY 4.0), prévision `meteo_prevision` (Open-Meteo, ou jusqu'à 19 modèles sans quota via ses fichiers publics AWS ; secours MET Norway), bulletins rédigés Skipass `meteo_bulletins_texte`, fiabilité des modèles par massif `meteo_fiabilite`, neige mesurée croisée avec les sorties Skitour et camptocamp `neige_reelle` | `METEOFRANCE_APPLICATION_ID`, `OPENMETEO_API_KEY` et `SKITOUR_CLE` (facultatives) |
| `skitour` | `skitour-mcp/` : massifs, sommets, départs, refuges, topos, sorties et conditions de [Skitour](https://skitour.fr) (Python 3, sans dépendance) | `SKITOUR_CLE` |
| `swiss-weather` | PyPI `swiss-weather-mcp` (MeteoSwiss) | aucune |
| `swiss` | npm `mcp-swiss` (SLF, MétéoSuisse, CFF…) | aucune |

## Réglages de l'environnement cloud (claude.ai/code → environnement → Modifier)

- **Variables d'environnement** : `METEOFRANCE_APPLICATION_ID=…` (l'Application ID du portail Météo-France, voir `bera-mcp/README.md`). Jamais dans le dépôt.
- `SKITOUR_CLE=…` : clé de l'API Skitour, requise par `skitour` et utilisée par `neige_reelle` du serveur `bera`. Jamais dans le dépôt.
- `OPENMETEO_API_KEY=…` (facultative) : sans elle, Open-Meteo répond 429 depuis le cloud (IP partagée) et `meteo_prevision` bascule sur les fichiers publics AWS, puis sur MET Norway.
- **Accès réseau** : « Complet », ou « Personnalisé » avec au moins
  `public-api.meteofrance.fr`, `portail-api.meteofrance.fr`, `*.meteoswiss.ch`, `*.admin.ch`, `*.geo.admin.ch`, `*.slf.ch`, `*.opendata.swiss`, `transport.opendata.ch`, `api.open-meteo.com`, `customer-api.open-meteo.com`, `openmeteo.s3.amazonaws.com`, `raw.githubusercontent.com`, `api.met.no`, `bollettini.aineva.it`, `www.skipass.com`, `skitour.fr`, `api.camptocamp.org`.

Dans un projet claude.ai, choisis cet environnement dans les réglages du projet : sans choix, les sessions tournent sur
l'environnement intégré, qui bloque toutes les sources météo (`meteo_prevision` répond alors « injoignable »).

Les serveurs s'installent au premier lancement (npm, pip/uvx) puis démarrent ; `.claude/settings.json` les approuve d'office.

## Alerte poudreuse

`node bera-mcp/scripts/alerte-poudreuse.mjs --etat etat.json` : 9 massifs autour d'Annecy, de demain à J+4. Affiche `RIEN`, ou le message quand
la médiane des modèles donne au moins 20 cm en 24 h (vus par 60 % d'entre eux) avec 30 km/h de vent moyen au plus vers 3000 m et sans pluie.
Chaque alerte rappelle le risque du BERA et n'est pas répétée (état dans `etat.json.nouveau`, à renommer après envoi). Seuils : `SEUILS` dans `bera-mcp/poudreuse.js`.

## Mise à jour du BERA

La référence est ce dépôt, branche `main`. Toute modification passe par une pull request ; rien n'est à copier depuis un ordinateur.

L'environnement cloud « Default » installe ce dépôt avec son script d'installation (`git clone` dans `/opt/mcp-cloud`). Ce script est mis en cache : après une fusion, les nouvelles sessions peuvent garder l'ancien code jusqu'au renouvellement du cache. Modifier le script le renouvelle tout de suite.
