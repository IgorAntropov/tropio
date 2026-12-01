import { readFile } from 'node:fs/promises';
import {
  join,
  resolve,
} from 'node:path';
import process from 'node:process';
import {
  fileURLToPath,
  URL,
} from 'node:url';

export async function kafkaConfig(principal, env = process.env) {
  if (!['travel', 'geo', 'analytics', 'social'].includes(principal)) {
    throw new TypeError('Unknown Kafka principal');
  }
  const directory = resolve(fileURLToPath(new URL('../../', import.meta.url)), env.TROPIO_KAFKA_TLS_DIR || '.local/kafka');
  const [ca, cert, key] = await Promise.all(['ca.crt', principal + '.crt', principal + '.key'].map(file => readFile(join(directory, file))));
  return {
    brokers: (env.TROPIO_KAFKA_BROKERS || '127.0.0.1:' + (env.TROPIO_KAFKA_PORT || 9094)).split(',').map(broker => broker.trim()),
    clientId: 'tropio-' + principal,
    ssl: {
      ca,
      cert,
      key,
      rejectUnauthorized: true,
    },
  };
}
