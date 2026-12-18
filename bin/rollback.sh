#!/bin/sh
# Switch back to the release that was running before the last update.
# Usage: sudo /opt/propshelf/current/bin/rollback.sh
set -eu
HOME_DIR="${PROPSHELF_HOME:-/opt/propshelf}"
[ -f "$HOME_DIR/previous" ] || { echo "No previous release recorded." >&2; exit 1; }
prev=$(cat "$HOME_DIR/previous")
[ -d "$HOME_DIR/$prev" ] || { echo "Previous release $prev is missing." >&2; exit 1; }
ln -sfn "$prev" "$HOME_DIR/current.rollback"
mv -T "$HOME_DIR/current.rollback" "$HOME_DIR/current"
rm -f "$HOME_DIR/pending-update"
echo "Switched back to $prev. Restarting…"
systemctl restart propshelf 2>/dev/null || echo "Restart the propshelf service to finish."
echo "Database backups are in $HOME_DIR/data/backups if you need one."
