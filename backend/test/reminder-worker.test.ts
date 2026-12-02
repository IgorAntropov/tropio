import {
  expect,
  it,
  vi,
} from 'vitest';
import { ReminderWorker } from '../src/notification/reminder-worker.js';

it('keeps reminders, push and application intake active during an email batch and waits for delivery at shutdown', async () => {
  vi.useFakeTimers();
  let releaseProvider!: () => void;
  const provider = new Promise<void>((resolve) => {
    releaseProvider = resolve;
  });
  const runTick = vi.fn(async () => 0);
  const runDelivery = vi.fn(async () => 0);
  const run = vi.fn(() => provider);
  const intake = { run: vi.fn(async () => undefined) };
  const chatIntake = { run: vi.fn(async () => undefined) };
  const chatPush = { run: vi.fn(async () => 0) };
  const chatEmail = { run: vi.fn(() => provider) };
  const worker = new ReminderWorker(
    { runTick },
    { runDelivery },
    { run },
    intake,
    true,
    chatIntake,
    chatPush,
    chatEmail,
    true,
  );
  try {
    worker.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(intake.run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(runTick).toHaveBeenCalledTimes(2);
    expect(runDelivery).toHaveBeenCalledTimes(2);
    expect(intake.run).toHaveBeenCalledTimes(2);
    expect(chatIntake.run).toHaveBeenCalledTimes(2);
    expect(chatPush.run).toHaveBeenCalledTimes(2);
    expect(chatEmail.run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);

    let stopped = false;
    const shutdown = worker.onModuleDestroy().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    releaseProvider();
    await shutdown;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runTick).toHaveBeenCalledTimes(2);
    expect(intake.run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledTimes(1);
  }
  finally {
    releaseProvider();
    await worker.onModuleDestroy();
    vi.useRealTimers();
  }
});
