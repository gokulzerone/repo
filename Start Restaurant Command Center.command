#!/usr/bin/env bash
# Double-click this file to start the Restaurant Operations Command Center.
# Works on macOS and Linux. Keep this window open while you use the app.

cd "$(dirname "$0")" || exit 1

echo ""
echo "  Restaurant Operations Command Center"
echo "  ------------------------------------"
echo ""

open_browser() {
  if command -v open >/dev/null 2>&1; then open "$1"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1"
  fi
}

pause_and_exit() {
  echo ""
  echo "  Press Enter to close this window."
  read -r _
  exit "${1:-1}"
}

# --- Node.js ---------------------------------------------------------------
if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js is not installed on this computer."
  echo ""
  echo "  This app needs it to run. Opening nodejs.org for you now - download"
  echo "  the LTS version, install it, then double-click this file again."
  open_browser "https://nodejs.org/en/download"
  pause_and_exit 1
fi

if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=5)?0:1)'; then
  echo "  Node.js $(node -v) is installed, but this app needs v22.5 or newer."
  echo ""
  echo "  Opening nodejs.org - install the LTS version, then try again."
  open_browser "https://nodejs.org/en/download"
  pause_and_exit 1
fi

# --- demo data -------------------------------------------------------------
# --ensure rebuilds only when the data is missing or was left half-built, so an
# interrupted first run repairs itself on the next launch.
if [ ! -f data/ops.db ]; then
  echo "  First run: building ten weeks of restaurant data (about two seconds)..."
fi
if ! node --no-warnings src/db/seed.js --ensure; then
  echo ""
  echo "  Could not build the restaurant data. The message above says why."
  pause_and_exit 1
fi

# --- pick a free port ------------------------------------------------------
PORT=$(node --no-warnings -e '
const net = require("net");
const free = (p) => new Promise((resolve) => {
  const s = net.createServer();
  s.once("error", () => resolve(false));
  s.once("listening", () => s.close(() => resolve(true)));
  s.listen(p, "127.0.0.1");
});
(async () => {
  for (let p = 3000; p < 3010; p += 1) if (await free(p)) return console.log(p);
  console.log(3000);
})();
')
export PORT

echo "  Opening http://localhost:$PORT in your browser."
echo "  Leave this window open. Close it (or press Ctrl+C) to stop the app."
echo ""

( sleep 2; open_browser "http://localhost:$PORT" ) &
node --no-warnings server.js
