set -euo pipefail
umask 077

if [[ $# != 3 || ! $1 =~ ^[0-9a-f]{40}$ || ! $2 =~ ^[0-9a-f]{64}$ ||
  ! $3 =~ ^[A-Za-z0-9+/]{1,1024}={0,2}$ ]]; then
  printf '%s\n' 'Expected a commit SHA, artifact digest and release signature.' >&2
  exit 2
fi

if ! command -v ffprobe >/dev/null || ! encoders=$(ffmpeg -hide_banner -encoders) ||
  ! awk '$2 == "aac" { aac = 1 } $2 == "libx264" { h264 = 1 } END { exit !(aac && h264) }' <<<"$encoders"; then
  printf '%s\n' 'Install FFmpeg with ffprobe and the AAC and libx264 encoders before activating this release.' >&2
  exit 1
fi

if ! command -v pdfinfo >/dev/null; then
  printf '%s\n' 'Install poppler-utils with pdfinfo before activating this release.' >&2
  exit 1
fi

root=/srv/trulala
shared=$root/shared
release=$root/releases/$1
services=(trulala-backend trulala-events trulala-app trulala-landing)
runtime_files=(backend.env events.env nuxt.env)
install -d -m 0755 "$root/releases"
exec 9>/run/lock/trulala-deploy.lock
flock -w 600 9
available_kib=$(df -Pk "$root/releases" | awk 'NR == 2 { print $4 }')
if [[ ! $available_kib =~ ^[0-9]+$ || $available_kib -lt 3145728 ]]; then
  printf '%s\n' 'At least 3 GiB of free disk space is required for a release.' >&2
  exit 1
fi
incoming=$(mktemp -d "$root/releases/.incoming-XXXXXXXX")
trap 'rm -rf -- "$incoming"' EXIT
printf '%s' "$3" | base64 --decode > "$incoming/signature"
printf '%s %s\n' "$1" "$2" |
  ssh-keygen -Y verify -f /etc/trulala/release-signers -I trulala-ci -n trulala-release -s "$incoming/signature"
head -c 536870913 > "$incoming/release.tar.gz"
test "$(stat -c %s "$incoming/release.tar.gz")" -le 536870912
printf '%s  %s\n' "$2" "$incoming/release.tar.gz" | sha256sum --check --status

check_runtime_environment() (
  cd "$1"
  bin/node --env-file="$shared/stack.env" --input-type=module -e '
    const runtime = await import("./infra/deploy/prepare-runtime.mjs");
    runtime.validateRuntimeEnvironment?.();
  '
)

if [[ -d $release ]]; then
  if [[ ! -f $release/.archive-sha256 || $(<"$release/.archive-sha256") != "$2" ]]; then
    printf '%s\n' 'A different archive is already registered for this commit.' >&2
    exit 1
  fi
  check_runtime_environment "$release"
else
  mkdir "$incoming/unpacked"
  (
    umask 022
    python3 -c '
import sys
import tarfile

with tarfile.open(sys.argv[1], "r:gz") as bundle:
    bundle.extractall(sys.argv[2], filter="data")
' "$incoming/release.tar.gz" "$incoming/unpacked"
  )
  test -x "$incoming/unpacked/bin/node"
  test -f "$incoming/unpacked/frontend/.output/server/index.mjs"
  test -f "$incoming/unpacked/backend/dist/main.js"
  check_runtime_environment "$incoming/unpacked"
  printf '%s\n' "$2" > "$incoming/unpacked/.archive-sha256"
  chmod 0755 "$incoming/unpacked"
  mv -T "$incoming/unpacked" "$release"
fi

previous=$(readlink -f "$root/current" || true)
rollback=0
if [[ $previous == "$root/releases/"* && $previous != "$release" ]]; then
  if cmp -s "$previous/compose.yaml" "$release/compose.yaml" &&
    cmp -s "$previous/infra/deploy/compose.production.yml" "$release/infra/deploy/compose.production.yml" &&
    diff -qr "$previous/infra/kafka" "$release/infra/kafka" >/dev/null &&
    diff -qr "$previous/backend/migrations" "$release/backend/migrations" >/dev/null; then
    for runtime_file in "${runtime_files[@]}"; do
      install -m 0600 "$shared/$runtime_file" "$incoming/$runtime_file"
    done
    rollback=1
  else
    systemctl stop "${services[@]}"
  fi
fi
export COMPOSE_PROJECT_NAME=trulala
export COMPOSE_ENV_FILES=$shared/stack.env
export COMPOSE_FILE="$release/compose.yaml:$release/infra/deploy/compose.production.yml"

cd "$release"
bin/node --env-file="$COMPOSE_ENV_FILES" infra/kafka/prepare.mjs
chgrp 1000 "$shared/kafka/broker.pem"
chmod 0440 "$shared/kafka/broker.pem"
docker compose up -d --wait --wait-timeout 240 postgres redis kafka clickhouse seaweedfs
bin/node --env-file="$COMPOSE_ENV_FILES" backend/migrations/migrate.mjs
bin/node --env-file="$COMPOSE_ENV_FILES" backend/migrations/clickhouse.mjs
restore_runtime() {
  for runtime_file in "${runtime_files[@]}"; do
    install -m 0600 "$incoming/$runtime_file" "$shared/.rollback-$runtime_file"
    mv -Tf "$shared/.rollback-$runtime_file" "$shared/$runtime_file"
  done
}

if ! bin/node --env-file="$COMPOSE_ENV_FILES" infra/deploy/prepare-runtime.mjs; then
  if [[ $rollback == 1 ]]; then
    restore_runtime
  fi
  exit 1
fi

switch_release() {
  ln -sfn "$1" "$root/.current-next"
  mv -Tf "$root/.current-next" "$root/current"
}

check_release() {
  for _ in {1..24}; do
    if curl -fsS --max-time 4 http://127.0.0.1:3000/api/v1/health >/dev/null &&
      curl -fsS --max-time 4 'http://127.0.0.1:3000/api/v1/catalog/trips?limit=1' >/dev/null &&
      curl -fsS --max-time 4 http://127.0.0.1:3002/ >/dev/null &&
      systemctl is-active --quiet trulala-events; then
      return 0
    fi
    sleep 2
  done
  return 1
}

switch_release "$release"
if systemctl restart "${services[@]}" && check_release; then
  if [[ $previous != "$release" ]]; then
    for stored in "$root/releases/"*; do
      if [[ -d $stored && ! -L $stored && ${stored##*/} =~ ^[0-9a-f]{40}$ &&
        $stored != "$release" && $stored != "$previous" ]]; then
        rm -rf -- "$stored"
      fi
    done
  fi
  printf 'Activated release %s\n' "$1"
  exit 0
fi

if [[ $rollback == 1 ]]; then
  restore_runtime
  switch_release "$previous"
  if systemctl restart "${services[@]}" && check_release; then
    printf 'Restored previous release %s\n' "$(basename "$previous")" >&2
  else
    printf '%s\n' 'The previous release also failed readiness checks.' >&2
  fi
else
  systemctl stop "${services[@]}"
  printf '%s\n' 'Automatic rollback requires identical migrations and infrastructure configuration.' >&2
fi
exit 1
