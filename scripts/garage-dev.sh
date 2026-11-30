#!/usr/bin/env bash
# Start a throwaway single-node Garage on localhost:3900 with one bucket and
# one key, and print the GHR_ACTIONS_CACHE_* settings that point the action at
# it, one NAME=value per line (append them to $GITHUB_ENV in CI, or `export`
# them locally). Used by the S3 round-trip test; never by the action itself.
#
#   scripts/garage-dev.sh          start it and print the settings
#   scripts/garage-dev.sh stop     remove it
set -euo pipefail

NAME=cache-garage-dev
# Pinned by tag and digest, like every image the fleet runs.
IMAGE=dxflrs/garage:v2.5.0@sha256:677e5b758e4425a325b811c425c026bf35a4bf42f7ddbaa773de3f4fd779a5a5
BUCKET=actions-cache

if [ "${1:-}" = stop ]; then
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    exit 0
fi

dir=$(mktemp -d)
cat >"$dir/garage.toml" <<TOML
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "[::]:3901"
rpc_public_addr = "127.0.0.1:3901"
rpc_secret = "$(openssl rand -hex 32)"

[s3_api]
s3_region = "garage"
api_bind_addr = "[::]:3900"
TOML

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p 127.0.0.1:3900:3900 \
    -v "$dir/garage.toml:/etc/garage.toml:ro" "$IMAGE" >/dev/null

g() { docker exec "$NAME" /garage "$@" 2>/dev/null; }

for _ in $(seq 1 30); do
    g status >/dev/null 2>&1 && break
    sleep 1
done
node=$(g node id -q | cut -d@ -f1)
g layout assign -z dc1 -c 1G "$node" >/dev/null
g layout apply --version 1 >/dev/null
g bucket create "$BUCKET" >/dev/null
key=$(g key create ci)
g bucket allow --read --write "$BUCKET" --key ci >/dev/null

id=$(printf '%s\n' "$key" | awk '/Key ID:/ {print $NF}')
secret=$(printf '%s\n' "$key" | awk '/Secret key:/ {print $NF}')
if [ -z "$secret" ]; then
    secret=$(g key info ci --show-secret | awk '/Secret key:/ {print $NF}')
fi

echo "GHR_ACTIONS_CACHE_ENDPOINT=http://127.0.0.1:3900"
echo "GHR_ACTIONS_CACHE_BUCKET=$BUCKET"
echo "GHR_ACTIONS_CACHE_ACCESS_KEY_ID=$id"
echo "GHR_ACTIONS_CACHE_SECRET_ACCESS_KEY=$secret"
