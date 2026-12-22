# MCP BERA

Serveur MCP qui récupère les bulletins d'estimation du risque d'avalanche (BERA) de Météo-France via l'API publique DPBRA.

Outils BERA : `bera_liste_massifs`, `bera_bulletin` (texte / json / xml), `bera_comparer`.

Outils observations et vigilance (même application Météo-France, abonnée aussi aux API « Données Publiques Observation », « Paquet Observations » et « Vigilance ») :
- `meteo_stations` : cherche des stations (nom, département, distance d'un point, altitude, Nivôse seulement).
- `meteo_observations` : mesures réelles des stations (dernière obs, et bilan sur 1 à 120 h : T mini/maxi, rafale maxi, précipitations, évolution de la hauteur de neige), tableau horaire en option. API DPObs **v2** et DPPaquetObs **v2** (la v1 renvoie 403).
- `meteo_vigilance` : vigilance en cours par département pour aujourd'hui et demain ; bulletin rédigé ajouté seulement en orange ou rouge.

Bulletins rédigés (sans clé) :
- `meteo_bulletins_texte` : derniers bulletins de [Skipass](https://www.skipass.com/news/_bulletin-neige/) (titre, date, accroche, lien) et court extrait par zone. L'article n'est ni lu ni recopié. Cache disque de 3 h ; si le site ne répond pas, la dernière copie est renvoyée et signalée. wepowder n'est pas inclus : le site bloque les accès automatisés (défi Cloudflare).

Clé : sur https://portail-api.meteofrance.fr (abonnement à l'API « Bulletins Neige et Avalanches »), menu Mes API > Générer token, copier l'**Application ID** puis lancer `scripts/set-cle.sh` (saisie masquée, écrit `METEOFRANCE_APPLICATION_ID` dans `.env`). Les jetons sont alors renouvelés automatiquement. Une clé API (`scripts/set-cle.sh --api-key`) expire, elle, à la date choisie. Le `.env` est relu à chaque appel : pas besoin de redémarrer le serveur.

Tests : `node test/handshake.mjs` (BERA), `node test/obs-vigilance.mjs` (observations et vigilance), `node test/bulletins.mjs` (bulletins rédigés ; `--direct` pour interroger Skipass)
