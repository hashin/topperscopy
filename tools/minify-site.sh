#!/usr/bin/env bash
# Deploy-time minification of the three hand-written assets in a staged site dir (DECISION-64, PERF-AUDIT-2026-12-14 R9).
# The repo keeps the readable source; only the copy under <site>/ is minified. Any failure (npm unreachable, a bad output) leaves that
# one file as it was, so a deploy never fails on this step.   usage: tools/minify-site.sh _site
set -u
site="${1:?usage: minify-site.sh <site dir>}"
TERSER=terser@5.51.4 LCSS=lightningcss-cli@1.33.0
tmp=$(mktemp -d)
one() {  # one <file> <tool command...>: write the minified output to tmp, keep it only if it is sane and smaller
  local name="$1" f="$site/$1"; shift
  [ -f "$f" ] || return 0
  if "$@" > /dev/null 2>"$tmp/err" && [ -s "$tmp/out" ] && [ "$(wc -c < "$tmp/out")" -lt "$(wc -c < "$f")" ]; then
    if [[ "$f" == *.js ]] && ! node --check "$tmp/out" 2>/dev/null; then echo "::warning::minified $name failed node --check, kept the original"; return 0; fi
    echo "minified $name: $(wc -c < "$f") -> $(wc -c < "$tmp/out") bytes"; cp "$tmp/out" "$f"
  else
    echo "::warning::could not minify $name, kept the original: $(head -c 200 "$tmp/err")"
  fi
}
one assets/app.js   npx --yes "$TERSER" "$site/assets/app.js" -c -m -o "$tmp/out"
one assets/pyq.js   npx --yes "$TERSER" "$site/assets/pyq.js" -c -m -o "$tmp/out"
one assets/style.css npx --yes "$LCSS" --minify "$site/assets/style.css" -o "$tmp/out"
rm -rf "$tmp"
