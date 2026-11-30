#!/usr/bin/env bash
# Save a directory to the S3 store through the built action, delete it, and
# restore it, the way a runner runs the action: dist/ bundles, INPUT_*
# variables, and GHR_ACTIONS_CACHE_* naming the store. Expects those settings
# in the environment (scripts/garage-dev.sh prints them). Exits non-zero on any
# mismatch.
set -euo pipefail

action=$(cd "$(dirname "$0")/.." && pwd)
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$work"' EXIT
export GITHUB_REPOSITORY=${GITHUB_REPOSITORY:-aurum-alpha/cache}
export GITHUB_EVENT_NAME=push GITHUB_REF=refs/heads/main
export RUNNER_TEMP="$work/tmp" GITHUB_WORKSPACE="$work"
export GITHUB_OUTPUT="$work/output" GITHUB_STATE="$work/state"
mkdir -p "$RUNNER_TEMP" && touch "$GITHUB_OUTPUT" "$GITHUB_STATE"
cd "$work"

key="roundtrip-$(date +%s)-$$"
export INPUT_PATH=payload INPUT_KEY="$key"

mkdir payload
head -c 5000000 /dev/urandom >payload/blob
echo hello >payload/hello.txt
want=$(cd payload && find . -type f -exec shasum -a 256 {} + | sort)

# An output's last value; @actions/core writes each as NAME<<DELIMITER.
out() {
    awk -v n="$1" '$0 ~ "^" n "<<" { d = substr($0, length(n) + 3); getline v; val = v }
        END { print val }' "$GITHUB_OUTPUT"
}

echo "== save $key"
node "$action/dist/save-only/index.js" | tee save.log
grep -q "Using the S3 cache" save.log
grep -q "Cache saved with key: $key" save.log

echo "== save again: the entry exists and is not overwritten"
node "$action/dist/save-only/index.js" | tee save2.log
grep -q "already exists" save2.log

rm -rf payload
echo "== restore exact"
: >"$GITHUB_OUTPUT"
node "$action/dist/restore-only/index.js" | tee restore.log
[ "$(out cache-hit)" = true ] || { echo "cache-hit was '$(out cache-hit)'"; exit 1; }
got=$(cd payload && find . -type f -exec shasum -a 256 {} + | sort)
[ "$want" = "$got" ] || { echo "restored files differ"; exit 1; }

rm -rf payload
echo "== restore by prefix: a restore key, not an exact hit"
: >"$GITHUB_OUTPUT"
env INPUT_KEY="roundtrip-none-$$" "INPUT_RESTORE-KEYS=${key%-*}" \
    node "$action/dist/restore-only/index.js" | tee prefix.log
[ "$(out cache-hit)" = false ] || { echo "cache-hit was '$(out cache-hit)'"; exit 1; }
[ "$(out cache-matched-key)" = "$key" ] || { echo "matched '$(out cache-matched-key)'"; exit 1; }
[ -f payload/hello.txt ]

rm -rf payload
echo "== miss"
: >"$GITHUB_OUTPUT"
INPUT_KEY="never-saved-$$" node "$action/dist/restore-only/index.js" | tee miss.log
grep -q "Cache not found" miss.log
[ ! -e payload ]

echo "== store unreachable: a warning and a miss, within seconds, never a failure"
: >"$GITHUB_OUTPUT"
start=$(date +%s)
GHR_ACTIONS_CACHE_ENDPOINT=http://127.0.0.1:1 \
    node "$action/dist/restore-only/index.js" | tee down.log
elapsed=$(( $(date +%s) - start ))
grep -q "::warning::Failed to restore" down.log
! grep -q "::error::" down.log
[ "$elapsed" -lt 20 ] || { echo "took ${elapsed}s"; exit 1; }

echo "== no settings: the stock GitHub path, which here has no service"
: >"$GITHUB_OUTPUT"
env -u GHR_ACTIONS_CACHE_ENDPOINT -u GHR_ACTIONS_CACHE_BUCKET \
    -u GHR_ACTIONS_CACHE_ACCESS_KEY_ID -u GHR_ACTIONS_CACHE_SECRET_ACCESS_KEY \
    node "$action/dist/restore-only/index.js" | tee stock.log
! grep -q "Using the S3 cache" stock.log

echo "ok: round trip passed"
