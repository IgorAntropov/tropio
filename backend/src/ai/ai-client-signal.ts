import type { NodeResponse } from '@nestjs/platform-node';

export async function withClientSignal<T>(response: NodeResponse | undefined, run: (signal: AbortSignal) => Promise<T>) {
  const client = new AbortController();
  const onClose = () => client.abort();
  if (response?.destroyed) {
    onClose();
  }
  response?.once('close', onClose);
  try {
    return await run(client.signal);
  }
  finally {
    response?.off('close', onClose);
  }
}
