set -euo pipefail
umask 077

if [[ $(id -u) != 0 || $# != 3 ]]; then
  printf '%s\n' 'Run as root with SSH and signing public keys and a Caddy password hash file.' >&2
  exit 2
fi

source_directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
root=/srv/trulala
read -r key_type key_data _ < "$1"
read -r signing_type signing_data _ < "$2"
preview_hash=$(<"$3")
if [[ $key_type != ssh-ed25519 || ! $key_data =~ ^[A-Za-z0-9+/]+={0,2}$ ||
  $signing_type != ssh-ed25519 || ! $signing_data =~ ^[A-Za-z0-9+/]+={0,2}$ || $signing_data == "$key_data" ||
  ! $preview_hash =~ ^\$2[aby]\$[0-9]{2}\$[A-Za-z0-9./]{53}$ ]]; then
  printf '%s\n' 'Expected separate Ed25519 public keys and a bcrypt password hash.' >&2
  exit 2
fi

for command in caddy curl docker flock openssl python3 ssh-keygen visudo; do
  command -v "$command" >/dev/null
done
docker compose version >/dev/null
python3 -c 'from tarfile import data_filter'
TRULALA_PREVIEW_HASH=$preview_hash caddy validate --config "$source_directory/Caddyfile" --adapter caddyfile

id trulala >/dev/null 2>&1 || useradd --system --user-group --shell /usr/sbin/nologin trulala
id trulala-deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash trulala-deploy
install -d -m 0755 "$root" "$root/releases" /usr/local/libexec /etc/trulala
install -d -m 0750 -g trulala "$root/shared"
install -d -m 0700 -o trulala-deploy -g trulala-deploy /home/trulala-deploy/.ssh

key_line="restrict,command=\"/usr/bin/bash /usr/local/libexec/trulala-ssh-command\" $key_type $key_data"
authorized_keys=/home/trulala-deploy/.ssh/authorized_keys
if [[ ! -e $authorized_keys ]]; then
  install -m 0600 -o trulala-deploy -g trulala-deploy /dev/null "$authorized_keys"
fi
if ! grep -Fxq -- "$key_line" "$authorized_keys"; then
  printf '%s\n' "$key_line" >> "$authorized_keys"
fi

temporary=$(mktemp)
trap 'rm -f -- "$temporary"' EXIT
printf '%s\n' 'trulala-deploy ALL=(root) NOPASSWD: /usr/bin/bash /usr/local/libexec/trulala-activate-release *' > "$temporary"
visudo -cf "$temporary"
install -m 0440 "$temporary" /etc/sudoers.d/trulala-deploy
install -m 0755 "$source_directory/activate-release.sh" /usr/local/libexec/trulala-activate-release
install -m 0755 "$source_directory/ssh-command.sh" /usr/local/libexec/trulala-ssh-command
printf 'trulala-ci namespaces="trulala-release" %s %s\n' "$signing_type" "$signing_data" > /etc/trulala/release-signers

if [[ ! -e $root/shared/stack.env ]]; then
  stack_config=$(mktemp "$root/shared/.stack-XXXXXXXX")
  for variable in TROPIO_POSTGRES_PASSWORD TROPIO_REDIS_PASSWORD TROPIO_CLICKHOUSE_PASSWORD TROPIO_BFF_PROXY_SECRET TROPIO_S3_ACCESS_KEY_ID TROPIO_S3_SECRET_ACCESS_KEY; do
    printf '%s=%s\n' "$variable" "$(openssl rand -hex 32)"
  done > "$stack_config"
  printf 'TROPIO_KAFKA_TLS_DIR=%s/shared/kafka\n' "$root" >> "$stack_config"
  mv -T "$stack_config" "$root/shared/stack.env"
fi

printf 'TRULALA_PREVIEW_HASH=%s\n' "$preview_hash" > "$root/shared/caddy.env"
install -d -m 0755 /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=%s/shared/caddy.env\n' "$root" > /etc/systemd/system/caddy.service.d/trulala.conf
install -m 0644 "$source_directory/Caddyfile" /etc/caddy/Caddyfile
install -m 0644 "$source_directory"/systemd/trulala-*.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable trulala-backend trulala-events trulala-app trulala-landing
systemctl enable --now caddy
systemctl restart caddy
