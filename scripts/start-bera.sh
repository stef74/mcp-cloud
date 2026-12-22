#!/usr/bin/env bash
# Lance le MCP BERA (Météo-France). Installe les dépendances au premier lancement.
# La clé vient de la variable d'environnement METEOFRANCE_APPLICATION_ID (réglée dans l'environnement cloud).
cd "$(dirname "$0")/../bera-mcp" || exit 1
if [ ! -d node_modules/@openmeteo/file-reader ]; then npm ci --no-audit --no-fund 1>&2 || npm install --no-audit --no-fund 1>&2; fi
export NODE_USE_ENV_PROXY=1  # le fetch de Node passe par le proxy du cloud (HTTPS_PROXY)
exec node server.js
