# MCP BERA

Serveur MCP qui récupère les bulletins d'estimation du risque d'avalanche (BERA) de Météo-France via l'API publique DPBRA.

Outils BERA : `bera_liste_massifs`, `bera_bulletin` (texte / json / xml), `bera_comparer`.

Outil Italie, sans clé : `bera_italie`, bulletins de la Vallée d'Aoste (26 secteurs `IT-23-AO-xx`) et du Piémont (14 secteurs `IT-21-xx-xx`), en français. Sans secteur : tableau comparatif ; avec secteur : bulletin complet (texte / json, champs proches du BERA). Source : JSON CAAML v6 d'[AINEVA](https://bollettini-en.aineva.it/more/open-data), licence CC BY 4.0, attribution ajoutée à chaque réponse. Les noms de secteurs viennent du [référentiel EAWS](https://gitlab.com/eaws/eaws-regions) (CC0) : ceux du JSON sont périmés pour le Piémont.

Outils observations et vigilance (même application Météo-France, abonnée aussi aux API « Données Publiques Observation », « Paquet Observations » et « Vigilance ») :
- `meteo_stations` : cherche des stations (nom, département, distance d'un point, altitude, Nivôse seulement).
- `meteo_observations` : mesures réelles des stations (dernière obs, et bilan sur 1 à 120 h : T mini/maxi, rafale maxi, précipitations, évolution de la hauteur de neige), tableau horaire en option. API DPObs **v2** et DPPaquetObs **v2** (la v1 renvoie 403).
- `meteo_vigilance` : vigilance en cours par département pour aujourd'hui et demain ; bulletin rédigé ajouté seulement en orange ou rouge.

Prévision : `meteo_prevision` (Open-Meteo ; secours : fichiers publics AWS, puis MET Norway), massifs des Alpes et des Pyrénées ou points libres.
- `comparer: true` : AROME, ICON et ECMWF côte à côte en un seul appel, avec les écarts et le niveau le plus pessimiste. « AROME » est prolongé par ARPEGE et s'arrête vers J+3 ; un jour couvert en partie est marqué « hors portée du modèle ».
- Iso 0 °C recalculé depuis les niveaux de pression (850 à 600 hPa) ; limite pluie-neige = iso 0 °C - 300 m, un ordre de grandeur (200 à 400 m selon l'intensité). Neige estimée à 1 cm par mm au-dessus de cette limite.

- `modeles: ["tous"]` (ou une liste) : jusqu'à 19 modèles, avec médiane, étendue et nombre de modèles qui voient au moins 5 cm. Lus dans les [fichiers publics d'Open-Meteo sur AWS](https://github.com/open-meteo/open-data) (CC BY 4.0) : ni clé, ni quota annoncé, contrairement à l'API (10 000 appels/jour par IP). Seuls quelques Ko par variable sont lus, à la cellule que choisirait l'API. Code dans `modeles.js`.
  - Fins : AROME, ICON-CH1, ICON-CH2, ICON-2I, ICON-D2, ALADIN, C-LAEF, HARMONIE (1 à 2,5 km, 1 à 5 jours). Dans les Pyrénées, seuls AROME et HARMONIE couvrent la zone.
  - Moyens et mondiaux : ICON-EU, ECMWF IFS, UKMO, ARPEGE, ICON, GFS, GRAPES, GEM, AIFS (IA), AIGFS (IA), GSM (7 à 55 km, 4 à 15 jours).
  - Limites : les modèles de plus de 10 km lissent le relief et sous-estiment souvent la neige en montagne ; ICON compte jusqu'à six versions dans la médiane ; ICON-CH1 et CH2 ne donnent pas le vent à 700 hPa.

Quel modèle croire : `meteo_fiabilite`, classement des 19 modèles par massif, à J+1 et J+3. `scripts/fiabilite-collecte.mjs` compare
chaque jour le passage de 12 h UTC de chaque modèle (fichiers `data_run` d'Open-Meteo, gardés 3 mois) aux stations Météo-France de plus de
900 m (data.gouv.fr). GitHub Actions (`.github/workflows/fiabilite.yml`) le lance tous les matins et range le résultat sur la branche
`donnees-fiabilite`, lue par l'outil. Note = 40 % précipitations + 30 % température (corrigée de 6,5 °C/km entre modèle et station) +
30 % rafales, chaque erreur étant divisée par celle de six modèles de référence aux mêmes stations et aux mêmes jours.
Sont dits « en tête » les modèles que le hasard des jours ne permet pas de départager du premier (tirages par blocs de 4 jours, 90 %).

Neige réelle : `neige_reelle`, massifs des Alpes. Croise trois sources et signale les écarts :
- hauteurs mesurées par les stations proches et les Nivôse (environ 4 jours d'historique horaire, pics aberrants écartés) ;
- sorties récentes de [Skitour](https://skitour.fr) (variable `SKITOUR_CLE`) et [camptocamp](https://www.camptocamp.org) (sans clé, CC BY-SA) : chaussage, note du ski, signes d'avalanche, neige tombée depuis la sortie ;
- enneigement du BERA. Aucun nom de pratiquant n'est renvoyé. Une source en panne est signalée, les autres sont rendues.

Bulletins rédigés (sans clé) :
- `meteo_bulletins_texte` : derniers bulletins de [Skipass](https://www.skipass.com/news/_bulletin-neige/) (titre, date, accroche, lien) et court extrait par zone. L'article n'est ni lu ni recopié. Cache disque de 3 h ; si le site ne répond pas, la dernière copie est renvoyée et signalée. wepowder n'est pas inclus : le site bloque les accès automatisés (défi Cloudflare).

Classement du week-end : `NODE_USE_ENV_PROXY=1 node scripts/week-end.mjs` (`--json` pour le détail). Classe pour samedi et dimanche, en ski de rando depuis Annecy, les 14 massifs des Alpes du Nord et 11 secteurs voisins : Valais, Chablais vaudois et Val d'Aoste (code dans `week-end.js` et `voisins.js`).
- Note sur 10 : neige fraîche des 72 h, neige au sol à 2000 m, vent, iso 0 °C, ciel, pluie, avalanche, route. Risque 3 : note plafonnée à 6.
- Écarté : risque 4 ou 5, risque 3 dans au moins 7 orientations sur 8, ou mauvais temps. Sans bulletin avalanche valable : non classé.
- Au-delà de la portée du BERA, le risque est marqué « estimé » (`*`) : dernier niveau connu, relevé si beaucoup de neige est prévue ou si la tendance est à la hausse, jamais abaissé.
- Voisins : bulletins du [SLF](https://www.slf.ch) et d'AINEVA (CC BY 4.0), valables un jour seulement ; neige au sol des stations suisses IMIS, inconnue côté Aoste.

Clé : sur https://portail-api.meteofrance.fr (abonnement à l'API « Bulletins Neige et Avalanches »), menu Mes API > Générer token, copier l'**Application ID**. Dans le cloud, le mettre dans la variable `METEOFRANCE_APPLICATION_ID` de l'environnement. Pour un essai sur un ordinateur, lancer `scripts/set-cle.sh` (saisie masquée, écrit la même variable dans `.env`). Les jetons sont alors renouvelés automatiquement. Une clé API (`scripts/set-cle.sh --api-key`) expire, elle, à la date choisie. Le `.env` est relu à chaque appel : pas besoin de redémarrer le serveur.

Tests : `node test/fiabilite.mjs` (classement des modèles, sans réseau), `node test/handshake.mjs` (BERA), `node test/week-end.mjs` (classement du week-end, sans réseau ; `--direct` pour un vrai classement), `node test/obs-vigilance.mjs` (observations et vigilance), `node test/meteo.mjs` (prévision en direct), `node test/meteo-modeles.mjs`, `node test/meteo-repli.mjs` et `node test/modeles.mjs` (prévision, sans réseau ; `--direct` pour comparer `modeles.js` à l'API), `node test/bulletins.mjs` (bulletins rédigés ; `--direct` pour interroger Skipass), `node test/neige.mjs` (neige réelle, sans réseau ; `--direct` pour un appel réel), `node test/eaws.mjs` (Italie, sans réseau ; `--live` ajoute l'appel réel)
