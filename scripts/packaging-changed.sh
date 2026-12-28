#!/usr/bin/env bash
# For ci.yml: says (as the step output `changed`) whether a pull request touches what decides if the
# installer and packages can be built. Everything else is covered by the tests, the typecheck and
# the bundling, and building the packages takes longer than all of these together.
# Expects the merge commit of the pull request checked out with its parents (fetch-depth: 2).
set -euo pipefail

# In the container of the Linux job the checkout belongs to another user, which git refuses.
if [ -n "${GITHUB_WORKSPACE:-}" ]; then git config --global --add safe.directory "$GITHUB_WORKSPACE"; fi

files=$(git diff --name-only HEAD^1 HEAD)
hits=$(grep -E '^(electron-builder\.yml|electron\.vite\.config\.ts|package(-lock)?\.json|\.npmrc|build/|scripts/|src/launcher/|\.github/workflows/(ci|release)\.yml$)' <<< "$files" || true)

if [ -n "$hits" ]; then
  echo "Packages are built, because of:"
  echo "$hits"
  changed=true
else
  echo "Nothing about packaging changed, no packages are built."
  changed=false
fi
echo "changed=$changed" >> "${GITHUB_OUTPUT:-/dev/null}"
