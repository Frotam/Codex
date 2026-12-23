#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
  echo "Sidhant needs Node.js 24 or newer. See README.md."
  read -r "reply?Press Return to close."
  exit 1
fi
if [[ ! -x node_modules/.bin/vite || ! -d node_modules/rrweb ]]; then
  npm ci --no-fund --no-audit
fi
echo "Open http://127.0.0.1:4000 after the build. Press Control-C here to stop the servers."
npm run local
