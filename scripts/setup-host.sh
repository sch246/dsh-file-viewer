#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VIEWER_PACKAGE="$ROOT/packages/dsh-file-viewer"
EDITOR_PACKAGE="$ROOT/packages/dsh-file-viewer-editor"
CHECKOUT="${DSH_CHECKOUT:?setup: set DSH_CHECKOUT to an explicit Harness checkout}"
PROFILE="${DSH_PROFILE:?setup: set DSH_PROFILE to an explicit profile name}"
PROFILE_HOME="${DSH_HOME:?set DSH_HOME to the selected Harness home}"
PROFILE_DIR="$PROFILE_HOME/profiles/$PROFILE"
MODE="${1:---check}"

if [ ! -f "$CHECKOUT/package.json" ] || ! git -C "$CHECKOUT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "setup: invalid DSH_CHECKOUT: $CHECKOUT" >&2
  exit 1
fi

run_dsh() {
  (cd "$CHECKOUT" && DSH_HOME="$PROFILE_HOME" node apps/cli/lib/bin.js "$@")
}

run_plugin() {
  run_dsh plugin --profile "$PROFILE" "$@"
}

verify_profile_install() {
  node "$ROOT/scripts/profile-peers.mjs" verify "$PROFILE_DIR"
  node "$ROOT/scripts/profile-state.mjs" --installed
}

case "$MODE" in
  --check)
    node "$ROOT/scripts/profile-state.mjs" --check
    test -f "$VIEWER_PACKAGE/package.json"
    test -f "$EDITOR_PACKAGE/package.json"
    echo 'setup: viewer and editor package sources are present'
    echo 'setup: inspection only; no profile, build artifact, Harness source, or service was changed'
    ;;
  --install)
    node "$ROOT/scripts/profile-state.mjs" --check
    DSH_CHECKOUT="$CHECKOUT" bash "$ROOT/scripts/build-host.sh"
    peer_sources="$(node "$ROOT/scripts/profile-peers.mjs" prepare "$PROFILE_DIR")"
    peer_packages=()
    if [ -n "$peer_sources" ]; then mapfile -t peer_packages <<<"$peer_sources"; fi
    run_plugin add "${peer_packages[@]}" "$VIEWER_PACKAGE" "$EDITOR_PACKAGE"
    verify_profile_install
    echo "setup: installed viewer bundle and editor dependency into profile $PROFILE"
    echo 'setup: no Harness source or service was changed; Bundle membership activates at the next externally managed start'
    ;;
  *)
    echo 'usage: pnpm run setup [--check|--install]' >&2
    exit 2
    ;;
esac
