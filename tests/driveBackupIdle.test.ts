import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createShellIdle, DriveBackupService } from '../src/features/external-apps/server/drive/driveBackupService.ts';

// The desktop shell's idle reading, on every platform (3 Dec 2026): none without a shell; none while present; while away,
// five minutes before the shell noticed plus the time since.
{
  let now = 1_000_000;
  const shell = new EventEmitter();
  const idle = createShellIdle(shell, false, () => now);
  assert.equal(idle(), null, 'no shell, no reading');
  shell.emit('gods-eye-present');
  assert.equal(idle(), 0);
  shell.emit('gods-eye-away');
  now += 10 * 60_000;
  assert.equal(idle(), 15 * 60_000);
  shell.emit('gods-eye-away');
  assert.equal(idle(), 15 * 60_000, 'a repeated away keeps the first moment');
  shell.emit('gods-eye-returned');
  assert.equal(idle(), 0);
  assert.equal(createShellIdle(new EventEmitter(), true, () => now)(), 0, 'a desktop shell starts present');
}

// The idle time is read only when a backup is otherwise due: not when automatic backup is off, not set up or not due.
{
  let now = Date.parse('2026-12-03T12:00:00Z'), samples = 0, token: object | null = null;
  const state = { settings: { autoSync: true, intervalHours: 24, idleMinutes: 15, keep: 3 }, recoveryKey: 'sealed', lastSuccessAt: now - 3600_000, attempts: [], restoreChecks: [] };
  const service = new DriveBackupService({
    store: { read: () => state }, tokens: { current: () => token }, now: () => now,
    systemIdleMs: async () => { samples += 1; return 60 * 60_000; },
  } as unknown as ConstructorParameters<typeof DriveBackupService>[0]);
  assert.equal(await service.tick(), false);
  assert.equal(samples, 0, 'not connected: no reading');
  token = { connectedAt: 1 };
  assert.equal(await service.tick(), false);
  assert.equal(samples, 0, 'last backup an hour ago, due in 23 hours: no reading');
  state.settings.autoSync = false;
  now += 24 * 3600_000;
  assert.equal(await service.tick(), false);
  assert.equal(samples, 0, 'automatic backup off: no reading');
  state.settings.autoSync = true;
  (service as unknown as { begin: () => Promise<void> }).begin = async () => {};
  assert.equal(await service.tick(), true, 'due and idle for an hour: it starts');
  assert.equal(samples, 1, 'one reading, when due');
}
console.log('Drive backup reads idle time from the desktop shell on every platform, and only when a backup is otherwise due.');
