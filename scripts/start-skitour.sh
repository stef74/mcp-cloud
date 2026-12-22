#!/usr/bin/env bash
# Lance le MCP Skitour (API skitour.fr). Python 3 seul, aucune dépendance.
# La clé vient de la variable d'environnement SKITOUR_CLE (réglée dans l'environnement cloud).
cd "$(dirname "$0")/../skitour-mcp" || exit 1
exec python3 server.py
