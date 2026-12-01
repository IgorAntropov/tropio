set -euo pipefail

export PATH="/opt/kafka/bin:$PATH"
config=/tmp/tropio-kafka.properties
ready=/tmp/tropio-kafka-completion-acls-ready
admin=(--bootstrap-server kafka:9092 --command-config /etc/tropio/kafka/admin.properties)
cat /etc/tropio/kafka/broker.properties > "$config"
printf 'advertised.listeners=INTERNAL://kafka:9092,HOST://127.0.0.1:%s,CONTROLLER://kafka:9093\n' "$TROPIO_KAFKA_PORT" >> "$config"

if [[ ! -f /var/lib/kafka/data/meta.properties ]]; then
  kafka-storage.sh format --cluster-id "$(kafka-storage.sh random-uuid)" --standalone --config "$config"
fi

rm -f "$ready"
kafka-server-start.sh "$config" &
broker=$!
trap 'kill -TERM "$broker" 2>/dev/null || true; wait "$broker" || true' EXIT
trap 'exit 0' TERM INT

for attempt in {1..12}; do
  kill -0 "$broker"
  if kafka-topics.sh "${admin[@]}" --list >/dev/null; then
    break
  fi
  sleep 1
done

create_topic() {
  kafka-topics.sh "${admin[@]}" --create --if-not-exists --topic "$1" --partitions 3 --replication-factor 1 \
    --config min.insync.replicas=1 --config cleanup.policy=delete --config retention.ms=604800000 --config message.timestamp.type=LogAppendTime
}

for owner in travel geo; do
  topic="tropio.$owner.domain"
  create_topic "$topic"
  kafka-acls.sh "${admin[@]}" --add --allow-principal "User:CN=$owner" --operation Write --topic "$topic"
  kafka-acls.sh "${admin[@]}" --add --allow-principal "User:CN=$owner" --operation IdempotentWrite --cluster
  kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=analytics --operation Read --topic "$topic"
done
create_topic tropio.travel.completions
kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=travel --operation Write --topic tropio.travel.completions --resource-pattern-type literal
kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=social --operation Read --topic tropio.travel.completions --resource-pattern-type literal
kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=social --operation Read --group tropio.social.completions --resource-pattern-type literal
kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=analytics --operation Read --group tropio.analytics.ingestion
touch "$ready"
wait "$broker"
