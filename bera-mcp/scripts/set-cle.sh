#!/bin/zsh
# Enregistre l'identifiant Météo-France dans .env sans l'afficher.
# Usage : scripts/set-cle.sh            -> Application ID (OAuth, n'expire pas, recommandé)
#         scripts/set-cle.sh --api-key  -> clé API (expire à la date choisie)
set -e
ENV_FILE="${0:A:h:h}/.env"
VAR=METEOFRANCE_APPLICATION_ID
[[ "$1" == "--api-key" ]] && VAR=METEOFRANCE_API_KEY

printf "Colle la valeur de %s (rien ne s'affiche), puis Entrée : " "$VAR"
read -rs VALUE
echo
VALUE="${VALUE//[[:space:]]/}"
[[ -z "$VALUE" ]] && { echo "Valeur vide, rien n'a été changé."; exit 1; }

touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
TMP="$(mktemp)"
# Retire l'ancienne valeur de cette variable ; avec un Application ID, retire aussi
# la clé API (sinon une clé périmée resterait à côté).
if [[ "$VAR" == METEOFRANCE_APPLICATION_ID ]]; then
  grep -v -E '^(METEOFRANCE_APPLICATION_ID|METEOFRANCE_API_KEY)=' "$ENV_FILE" > "$TMP" || true
else
  grep -v -E "^${VAR}=" "$ENV_FILE" > "$TMP" || true
fi
print -r -- "${VAR}=${VALUE}" >> "$TMP"
mv "$TMP" "$ENV_FILE"
chmod 600 "$ENV_FILE"
unset VALUE

echo "Enregistré dans $ENV_FILE. Test :"
cd "${0:A:h:h}"
node -e 'import("./api.js").then(a=>a.bulletin("Aravis")).then(({b})=>console.log("OK : BERA",b.massif,"reçu")).catch(e=>{console.log("ÉCHEC :",e.message);process.exit(1)})'
