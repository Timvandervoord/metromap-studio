#!/usr/bin/env bash
#
# Bump the asset version (?v=X.Y.Z) in every EJS partial and legacy import, plus
# the date-based release string in config.js. CDN URLs carry no ?v= and stay put.
#
#   npm run bump             # patch + 1
#   npm run bump -- 1.3.0    # explicit version
#
set -euo pipefail
cd "$(dirname "$0")/.."

config=public/frontend/sources/metromapdesigner/config.js
old="$(grep -rhoE '\?v=[0-9]+\.[0-9]+\.[0-9]+' src/views public/frontend | sort -u | sed 's/?v=//')"
[ "$(printf '%s\n' "$old" | wc -l)" -eq 1 ] || { echo "Mixed versions, fix by hand first:" $old; exit 1; }
new="${1:-${old%.*}.$(( ${old##*.} + 1 ))}"
[[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Not a version: $new"; exit 1; }

grep -rlF "?v=$old" src/views public/frontend | tr '\n' '\0' |
  OLD="$old" NEW="$new" xargs -0 perl -pi -e 's/\?v=\Q$ENV{OLD}\E(?![0-9.])/?v=$ENV{NEW}/g'

NEW="$new" perl -0pi -e 's/("name": "metromap-design-studio",\s+"version": ")[^"]+"/$1$ENV{NEW}"/g' package.json package-lock.json

# Release string: YYYY.M.D.N, where N counts the releases of that day.
today="$(date +%Y).$(( 10#$(date +%m) )).$(( 10#$(date +%d) ))"
current="$(sed -nE 's/.*appVersion: "release ([0-9.]+)".*/\1/p' "$config")"
if [ "${current%.*}" = "$today" ]; then release="$today.$(( ${current##*.} + 1 ))"; else release="$today.1"; fi
RELEASE="$release" perl -pi -e 's/(appVersion: "release )[0-9.]+"/$1$ENV{RELEASE}"/' "$config"

grep -q "release $release\"" "$config" || { echo "appVersion not updated in $config"; exit 1; }
echo "asset $old -> $new, release $release"
