#!/usr/bin/env bash
# Lance le MCP swiss-weather (MeteoSwiss, PyPI swiss-weather-mcp). Aucune clé.
cd "$(dirname "$0")/.." || exit 1
if command -v uvx >/dev/null 2>&1; then
  exec uvx --quiet --from swiss-weather-mcp swiss-weather-mcp-server
fi
V=.venv-swiss-weather
PY=""
for c in python3.13 python3.12 python3.11 python3.10; do command -v $c >/dev/null 2>&1 && { PY=$c; break; }; done
[ -z "$PY" ] && { echo "swiss-weather-mcp demande Python >= 3.10" >&2; exit 1; }
if [ ! -x "$V/bin/swiss-weather-mcp-server" ]; then
  rm -rf "$V"; "$PY" -m venv "$V" 1>&2 && "$V/bin/pip" install -q swiss-weather-mcp 1>&2 || exit 1
fi
exec "$V/bin/swiss-weather-mcp-server"
