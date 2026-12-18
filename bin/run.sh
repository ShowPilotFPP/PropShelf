#!/bin/sh
# Starts PropShelf for the standard (systemd) install. systemd runs this from
# $PROPSHELF_HOME/current/bin/run.sh and restarts it whenever it exits.
set -u
HOME_DIR="${PROPSHELF_HOME:-/opt/propshelf}"
cd "$HOME_DIR/current" || exit 1

export PROPSHELF_INSTALL=native
export PROPSHELF_HOME="$HOME_DIR"
export DATA_DIR="${DATA_DIR:-$HOME_DIR/data}"
export NODE_OPTIONS="${NODE_OPTIONS:-} --disable-warning=ExperimentalWarning"

started=$(date +%s)
node dist/server/index.cjs
code=$?

# If a freshly installed update dies within a minute, go back to the previous release.
if [ "$code" -ne 0 ] && [ -f "$HOME_DIR/pending-update" ] && [ -f "$HOME_DIR/previous" ] \
   && [ $(( $(date +%s) - started )) -lt 60 ]; then
  prev=$(cat "$HOME_DIR/previous")
  echo "PropShelf: the new version failed to start; rolling back to $prev" >&2
  ln -sfn "$prev" "$HOME_DIR/current.rollback" && mv -T "$HOME_DIR/current.rollback" "$HOME_DIR/current"
  rm -f "$HOME_DIR/pending-update"
fi
exit "$code"
