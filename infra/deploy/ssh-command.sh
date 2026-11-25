set -euo pipefail

if [[ ! ${SSH_ORIGINAL_COMMAND-} =~ ^deploy\ ([0-9a-f]{40})\ ([0-9a-f]{64})\ ([A-Za-z0-9+/]{1,1024}={0,2})$ ]]; then
  printf '%s\n' 'Only the deploy command is allowed.' >&2
  exit 2
fi

exec sudo -n /usr/bin/bash /usr/local/libexec/trulala-activate-release "${BASH_REMATCH[@]:1}"
