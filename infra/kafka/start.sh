set -euo pipefail

export PATH="/opt/kafka/bin:$PATH"
config=/tmp/tropio-kafka.properties
admin=(--bootstrap-server kafka:9092 --command-config /etc/tropio/kafka/admin.properties)
cat /etc/tropio/kafka/broker.properties > "$config"
printf 'advertised.listeners=INTERNAL://kafka:9092,HOST://127.0.0.1:%s,CONTROLLER://kafka:9093\n' "$TROPIO_KAFKA_PORT" >> "$config"

if [[ ! -f /var/lib/kafka/data/meta.properties ]]; then
  kafka-storage.sh format --cluster-id "$(kafka-storage.sh random-uuid)" --standalone --config "$config"
fi

rm -f /tmp/tropio-kafka-ready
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

for owner in travel geo; do
  topic="tropio.$owner.domain"
  kafka-topics.sh "${admin[@]}" --create --if-not-exists --topic "$topic" --partitions 3 --replication-factor 1 \
    --config min.insync.replicas=1 --config cleanup.policy=delete --config retention.ms=604800000 --config message.timestamp.type=LogAppendTime
  kafka-acls.sh "${admin[@]}" --add --allow-principal "User:CN=$owner" --operation Write --topic "$topic"
  kafka-acls.sh "${admin[@]}" --add --allow-principal "User:CN=$owner" --operation IdempotentWrite --cluster
  kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=analytics --operation Read --topic "$topic"
done
kafka-acls.sh "${admin[@]}" --add --allow-principal User:CN=analytics --operation Read --group tropio.analytics.ingestion
touch /tmp/tropio-kafka-ready
wait "$broker"
