set -euo pipefail

if [[ $(uname -s)/$(uname -m) != Linux/x86_64 ]]; then
  printf '%s\n' 'Build the deployment archive on Linux x86_64.' >&2
  exit 1
fi

archive=$(realpath -m -- "${1:?Provide the output archive path}")
mkdir -p -- "$(dirname -- "$archive")"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
release=$work/release
mkdir -p -- "$release"/{bin,frontend/public,infra}

pnpm --filter @tropio/backend deploy --prod --legacy "$release/backend"
cp -R -- backend/{dist,migrations,events,analytics} "$release/backend/"
cp -R -- frontend/.output "$release/frontend/"
cp -- frontend/public/trulala-192.png "$release/frontend/public/"
cp -- "$(command -v node)" "$release/bin/node"
cp -- compose.yaml "$release/"
cp -R -- infra/{deploy,kafka} "$release/infra/"
tar -czf "$archive" -C "$release" .
