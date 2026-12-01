import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  dirname,
  join,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = resolve(fileURLToPath(new URL('../../', import.meta.url)), process.env.TROPIO_KAFKA_TLS_DIR || '.local/kafka');
const principalFiles = name => [name + '.key', name + '.crt'];
const basePrincipals = ['travel', 'geo', 'analytics'];
const principals = ['kafka', ...basePrincipals, 'social'];
const baseFiles = ['ca.crt', 'broker.pem', ...basePrincipals.flatMap(principalFiles)];
const requiredFiles = process.env.TROPIO_SOCIAL_COMPLETION_CONSUMER_ENABLED === 'true'
  ? [...baseFiles, ...principalFiles('social')]
  : baseFiles;

async function ready(files) {
  try {
    await Promise.all(files.map(file => access(join(directory, file))));
    return true;
  }
  catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function prepare() {
  if (await ready(requiredFiles)) {
    return;
  }
  if (await ready(baseFiles)) {
    throw new Error('В текущем комплекте Kafka отсутствует сертификат Social. Для локального запуска укажи новый TROPIO_KAFKA_TLS_DIR');
  }
  await mkdir(dirname(directory), { recursive: true });
  const staging = await mkdtemp(directory + '-');
  const run = args => execFileSync('openssl', args, { cwd: staging, stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650',
      '-subj', '/CN=Tropio Local Kafka CA', '-keyout', 'ca.key', '-out', 'ca.crt',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
    for (const name of principals) {
      const key = name + '.key';
      const cert = name + '.crt';
      run(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=' + name,
        '-keyout', key, '-out', 'identity.csr']);
      const extensions = name === 'kafka'
        ? 'extendedKeyUsage=serverAuth,clientAuth\nsubjectAltName=DNS:kafka,DNS:localhost,IP:127.0.0.1'
        : 'extendedKeyUsage=clientAuth';
      await writeFile(join(staging, 'identity.ext'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n' + extensions + '\n');
      run(['x509', '-req', '-in', 'identity.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key',
        '-set_serial', '0x' + randomBytes(16).toString('hex'), '-days', '1825',
        '-sha256', '-extfile', 'identity.ext', '-out', cert]);
      await chmod(join(staging, key), 0o600);
    }
    const broker = await Promise.all(['kafka.key', 'kafka.crt'].map(file => readFile(join(staging, file))));
    await writeFile(join(staging, 'broker.pem'), Buffer.concat(broker), { mode: 0o444 });
    await chmod(join(staging, 'ca.crt'), 0o444);
    await Promise.all(['ca.key', 'identity.csr', 'identity.ext', 'kafka.key', 'kafka.crt'].map(file => rm(join(staging, file))));
    try {
      await rename(staging, directory);
    }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) || !(await ready(requiredFiles))) {
        throw error;
      }
    }
  }
  finally {
    await rm(staging, { recursive: true, force: true });
  }
}

await prepare();
