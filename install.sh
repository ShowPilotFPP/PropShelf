#!/usr/bin/env bash
# PropShelf installer for Debian/Ubuntu-style Linux with systemd (VMs, LXC containers, small servers).
#
#   curl -fsSL https://raw.githubusercontent.com/ShowPilotFPP/PropShelf/main/install.sh | sudo bash
#
# Installs the latest release into /opt/propshelf, runs it as the "propshelf" user under systemd,
# and sets it up so the app can update itself from its Account & settings screen.
# Re-running it upgrades to the latest release and keeps your data and settings.
set -euo pipefail

REPO="${PROPSHELF_REPO:-ShowPilotFPP/PropShelf}"
HOME_DIR="${PROPSHELF_HOME:-/opt/propshelf}"
SVC_USER=propshelf
ENV_FILE=/etc/propshelf.env
NODE_MIN=22.13.0

say() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run this as root (for example: curl … | sudo bash)."
command -v systemctl >/dev/null || die "This installer needs systemd. Use Docker instead (see the README)."
for c in curl tar sha256sum; do command -v "$c" >/dev/null || die "Missing '$c'. Install it and try again."; done

version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]; }
if ! command -v node >/dev/null || ! version_ge "$(node -v | sed 's/^v//')" "$NODE_MIN"; then
  if [ "${INSTALL_NODE:-}" = "yes" ] && command -v apt-get >/dev/null; then
    say "Installing Node.js 22 from NodeSource"
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  else
    die "PropShelf needs Node.js $NODE_MIN or newer. Install it, or re-run with INSTALL_NODE=yes to let this script install Node 22 (Debian/Ubuntu)."
  fi
fi
NODE_BIN="$(command -v node)"

say "Finding the latest release of $REPO"
API="https://api.github.com/repos/$REPO/releases/latest"
CODE="$(curl -sS -o "${TMPDIR:-/tmp}/propshelf-release.json" -w '%{http_code}' -H 'Accept: application/vnd.github+json' "$API" || true)"
case "$CODE" in
  200) ;;
  404) die "No PropShelf release has been published yet. Try again once one is out." ;;
  403|429) die "GitHub is rate-limiting this address. Wait a few minutes and try again." ;;
  *) die "Could not reach GitHub (HTTP ${CODE:-no answer})." ;;
esac
JSON="$(cat "${TMPDIR:-/tmp}/propshelf-release.json")"; rm -f "${TMPDIR:-/tmp}/propshelf-release.json"
TAR_URL="$(printf '%s' "$JSON" | grep -o '"browser_download_url": *"[^"]*propshelf-[^"]*\.tar\.gz"' | head -n1 | sed 's/.*"\(https[^"]*\)"/\1/' || true)"
[ -n "$TAR_URL" ] || die "The newest release doesn't have its install package yet (it's attached a few minutes after publishing). Try again shortly."
SUM_URL="$TAR_URL.sha256"
FILE="$(basename "$TAR_URL")"
VERSION="${FILE#propshelf-}"; VERSION="${VERSION%.tar.gz}"

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
say "Downloading PropShelf $VERSION"
curl -fsSL -o "$TMP/$FILE" "$TAR_URL"
curl -fsSL -o "$TMP/$FILE.sha256" "$SUM_URL"
(cd "$TMP" && sha256sum -c "$FILE.sha256" >/dev/null) || die "Checksum check failed; nothing was installed."

id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home-dir "$HOME_DIR" --shell /usr/sbin/nologin "$SVC_USER"
mkdir -p "$HOME_DIR/releases" "$HOME_DIR/data"
REL="$HOME_DIR/releases/$VERSION"
rm -rf "$REL" && mkdir -p "$REL"
tar -xzf "$TMP/$FILE" -C "$REL" --no-same-owner
if [ -L "$HOME_DIR/current" ]; then readlink "$HOME_DIR/current" > "$HOME_DIR/previous"; fi
ln -sfn "releases/$VERSION" "$HOME_DIR/current.new" && mv -T "$HOME_DIR/current.new" "$HOME_DIR/current"
chown -R "$SVC_USER:$SVC_USER" "$HOME_DIR"

if [ ! -f "$ENV_FILE" ]; then
  say "Writing $ENV_FILE"
  cp "$REL/.env.example" "$ENV_FILE"
  chmod 640 "$ENV_FILE"; chown root:"$SVC_USER" "$ENV_FILE"
fi

cat > /etc/systemd/system/propshelf.service <<UNIT
[Unit]
Description=PropShelf
After=network-online.target
Wants=network-online.target

[Service]
User=$SVC_USER
Group=$SVC_USER
Environment=PROPSHELF_HOME=$HOME_DIR
Environment=PATH=$(dirname "$NODE_BIN"):/usr/local/bin:/usr/bin:/bin
EnvironmentFile=-$ENV_FILE
ExecStart=$HOME_DIR/current/bin/run.sh
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$HOME_DIR

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable propshelf >/dev/null 2>&1
systemctl restart propshelf

PORT="$(grep -E '^PORT=' "$ENV_FILE" | cut -d= -f2 || true)"; PORT="${PORT:-3000}"
say "PropShelf $VERSION is running on port $PORT."
echo "    Open http://<this-machine>:$PORT and create your admin account."
echo "    Settings: $ENV_FILE   Data and backups: $HOME_DIR/data"
echo "    Logs: journalctl -u propshelf -f"
echo "    Before exposing it to the internet, put it behind HTTPS (see the README)."
