#!/usr/bin/env bash
# Prints the name of the screens package for the checked-out commit: pahuna-web-<key>.tar.gz, where <key> is
# the first 16 characters of sha256 over git's hashes of everything the screens are built from (the same SOURCE
# line as pack-web.mjs and deploy.sh). Commits that don't change the screens give the same name, so they share
# one package. Used by .github/workflows/screens.yml (which builds and uploads it) and deploy.sh (which downloads it).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source="$(git rev-parse HEAD:apps/web HEAD:packages/domain HEAD:pnpm-lock.yaml | paste -sd ' ')"
printf 'pahuna-web-%s.tar.gz\n' "$(printf '%s' "$source" | sha256sum | cut -c1-16)"
