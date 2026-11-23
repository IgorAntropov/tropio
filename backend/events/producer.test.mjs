import {
  expect,
  it,
  vi,
} from 'vitest';
import { outboxProducer } from './producer.mjs';

it('starts a new producer session after an ambiguous ACK before sending any other aggregate', async () => {
  const connect = vi.fn();
  const disconnect = vi.fn();
  const first = { connect, disconnect, send: vi.fn().mockRejectedValue(new Error('ambiguous ACK')) };
  const second = { connect, disconnect, send: vi.fn().mockResolvedValue([]) };
  const kafka = { producer: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second) };
  const relay = outboxProducer(kafka);
  await expect(relay.send({ key: 'first' })).rejects.toThrow('ambiguous ACK');
  expect(disconnect).toHaveBeenCalledTimes(1);
  await relay.send({ key: 'second' });
  await relay.send({ key: 'first' });
  expect(second.send.mock.calls).toEqual([[{ key: 'second' }], [{ key: 'first' }]]);
  expect(kafka.producer).toHaveBeenCalledTimes(2);
  await relay.disconnect();
});
