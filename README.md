# mcp-cloud

Serveurs MCP montagne pour les sessions cloud de Claude Code (claude.ai/code) :

| Serveur | Source | Clé |
|---|---|---|
| `bera` | `bera-mcp/` : BERA, observations des stations (Nivôse), vigilance Météo-France, bulletins avalanche Vallée d'Aoste et Piémont `bera_italie` (AINEVA, CC BY 4.0), prévision `meteo_prevision` (Open-Meteo, secours MET Norway), bulletins rédigés Skipass `meteo_bulletins_texte` | `METEOFRANCE_APPLICATION_ID`, `OPENMETEO_API_KEY` (facultative) |
| `swiss-weather` | PyPI `swiss-weather-mcp` (MeteoSwiss) | aucune |
| `swiss` | npm `mcp-swiss` (SLF, MétéoSuisse, CFF…) | aucune |

## Réglages de l'environnement cloud (claude.ai/code → environnement → Modifier)

- **Variables d'environnement** : `METEOFRANCE_APPLICATION_ID=…` (la valeur de `~/mcp-servers/bera-mcp/.env`). Jamais dans le dépôt.
- `OPENMETEO_API_KEY=…` (facultative) : sans elle, Open-Meteo répond 429 depuis le cloud (IP partagée) et `meteo_prevision` bascule sur MET Norway, moins fin en montagne.
- **Accès réseau** : « Complet », ou « Personnalisé » avec au moins
  `public-api.meteofrance.fr`, `portail-api.meteofrance.fr`, `*.meteoswiss.ch`, `*.admin.ch`, `*.geo.admin.ch`, `*.slf.ch`, `*.opendata.swiss`, `transport.opendata.ch`, `api.open-meteo.com`, `customer-api.open-meteo.com`, `api.met.no`, `bollettini.aineva.it`, `www.skipass.com`.

Dans un projet claude.ai, choisis cet environnement dans les réglages du projet : sans choix, les sessions tournent sur
l'environnement intégré, qui bloque toutes les sources météo (`meteo_prevision` répond alors « injoignable »).

Les serveurs s'installent au premier lancement (npm, pip/uvx) puis démarrent ; `.claude/settings.json` les approuve d'office.

## Mise à jour du BERA

Le code de référence reste `~/mcp-servers/bera-mcp` sur le Mac. Pour reporter une modification :

    rsync -a --exclude node_modules --exclude .env --exclude .DS_Store ~/mcp-servers/bera-mcp/ ~/mcp-servers/mcp-cloud/bera-mcp/
    cd ~/mcp-servers/mcp-cloud && git add -A && git commit -m "bera: màj" && git push
