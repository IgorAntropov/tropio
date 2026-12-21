import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  rm,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import {
  fileURLToPath,
  pathToFileURL,
} from 'node:url';

type DemoWorker = Pick<typeof import('./travel-demo.js'), 'applyTravelDemoVersion'>;

let worker: Promise<DemoWorker> | undefined;

export function loadDemoWorker() {
  worker ??= buildDemoWorker().catch((error) => {
    worker = undefined;
    throw error;
  });
  return worker;
}

async function buildDemoWorker(): Promise<DemoWorker> {
  const outputRoot = fileURLToPath(new URL('./dist/', import.meta.url));
  await mkdir(outputRoot, { recursive: true });
  const output = await mkdtemp(join(outputRoot, 'build-'));
  try {
    const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const config = fileURLToPath(new URL('./tsconfig.json', import.meta.url));
    const build = spawn(process.execPath, [compiler, '-p', config, '--outDir', output], { stdio: 'inherit' });
    const [exitCode] = await once(build, 'exit');
    if (exitCode !== 0) {
      throw new Error('Не удалось собрать локальную миграцию Travel и Geo.');
    }
    return await import(pathToFileURL(join(output, 'local/travel-demo.js')).href);
  }
  finally {
    await rm(output, { recursive: true, force: true });
  }
}
