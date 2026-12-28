#!/usr/bin/env bash
# Runs deck.mjs in a Linux container, on a clean checkout of HEAD: for Windows, and for any machine without Chromium.
# Same commands as deck.mjs. The evidence is copied to .deck-verify/ after every command, so it outlives the container.
set -euo pipefail
# Git Bash would rewrite /work and /evidence into Windows paths.
docker() { MSYS_NO_PATHCONV=1 command docker "$@"; }
here="$(cd "$(dirname "$0")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"
name="deck-verify-$(printf %s "$root" | cksum | cut -d' ' -f1)"
note="$(git -C "$root" rev-parse --absolute-git-dir)/deck-verify-out"
driver=/work/.claude/skills/verify-deck/deck.mjs
native() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else printf %s "$1"; fi; }

if [ "${1:-}" = start ]; then
  if docker container inspect "$name" >/dev/null 2>&1; then echo "A deck container is already up. Run stop first." >&2; exit 2; fi
  dirty="$(git -C "$root" status --porcelain -- hub scripts .claude/skills/verify-deck)"
  if [ -n "$dirty" ]; then printf 'Commit first: the evidence must name the commit it tested.\n%s\n' "$dirty" >&2; exit 2; fi
  commit="$(git -C "$root" rev-parse HEAD)"
  docker build -q -t fleetmates-deck-verify -f "$(native "$here/Dockerfile")" "$(native "$root/hub")" >/dev/null
  docker run -d --init --memory 4g --name "$name" -e DECK_VERIFY_COMMIT="$commit" fleetmates-deck-verify sleep infinity >/dev/null
  git -C "$root" archive "$commit" | docker exec -i "$name" tar -x -C /work
  out=".deck-verify/$(date -u +%Y%m%dT%H%M%SZ)-${commit:0:8}"
  mkdir -p "$root/$out"
  printf %s "$out" > "$note"
  set -- start --out /evidence
fi
docker container inspect "$name" >/dev/null 2>&1 || { echo "No deck container is up. Run start first." >&2; exit 2; }
out="$(cat "$note")"
code=0
docker exec -i "$name" node "$driver" "$@" || code=$?
docker cp -q "$name:/evidence/." "$(native "$root/$out")" || code=1
# A start that failed, and every stop, ends with no container.
if [ "$1" = stop ] || { [ "$1" = start ] && [ "$code" -ne 0 ]; }; then docker rm -f "$name" >/dev/null; rm -f "$note"; fi
# Printed last: a reader that closes the pipe early (stop | head -1) must not stop the clean-up above.
case "$1" in start | stop) echo "evidence $out" ;; esac
exit "$code"
