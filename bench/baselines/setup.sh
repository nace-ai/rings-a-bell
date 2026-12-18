#!/bin/sh
# Step 1: install the two pi session-search extensions the bench compares against, and build their own indexes over
# the frozen sessions. Run after bench/freeze.ts.
set -eu
W="${RAB_EVAL_DIR:-$HOME/.cache/rings-a-bell-eval}"
B="$W/baselines"
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -d "$W/agent/sessions" ] || { echo "No frozen sessions in $W/agent/sessions: run node bench/freeze.ts first." >&2; exit 1; }

mkdir -p "$B" "$B/hm-db"
cd "$B"
[ -f package.json ] || npm init -y >/dev/null
npm pkg set type=module
npm install --no-audit --no-fund pi-sessions@0.25.1 pi-hermes-memory@0.13.0 jiti@2.7.0 >/dev/null
# Node does not strip types inside node_modules, so their sources run from copies (jiti handles the rest).
rm -rf ps-src hm-src
cp -R node_modules/pi-sessions/extensions ps-src
cp -R node_modules/pi-hermes-memory/src hm-src
cp "$HERE"/*.ts .

echo "pi-sessions index:"
PI_CODING_AGENT_DIR="$W/agent" node node_modules/jiti/lib/jiti-cli.mjs ps-index.ts "$B/pi-sessions.db"
echo "pi-hermes-memory index:"
node node_modules/jiti/lib/jiti-cli.mjs hm.ts index "$W/agent/sessions"

# For the answering bench, pi-sessions runs as an extension: its index where it looks, search and recall on, the rest off.
mkdir -p "$W/agent/pi-sessions"
cp "$B/pi-sessions.db" "$W/agent/pi-sessions/index.sqlite"
cat > "$W/agent/settings.json" <<'EOF'
{
  "sessions": {
    "messaging": { "enable": false },
    "subagents": { "enable": false },
    "handoff": { "enable": false },
    "search": { "enable": true },
    "recall": { "enable": true },
    "autoTitle": { "enable": false },
    "hooks": { "enable": false }
  }
}
EOF
echo "Baselines ready in $B"
