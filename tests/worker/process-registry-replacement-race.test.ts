import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { spawn } from 'child_process';
import { logger } from '../../src/utils/logger.js';
import {
  registerProcess,
  unregisterProcess,
  getActiveProcesses,
  getActiveCount,
  createPidCapturingSpawn,
} from '../../src/services/worker/ProcessRegistry.js';

function clearRegistry() {
  for (const p of getActiveProcesses()) {
    unregisterProcess(p.pid);
  }
}

describe('ProcessRegistry replacement spawn overlap guard', () => {
  let loggerSpies: ReturnType<typeof spyOn>[] = [];

  beforeEach(() => {
    clearRegistry();
    loggerSpies = [
      spyOn(logger, 'info').mockImplementation(() => {}),
      spyOn(logger, 'debug').mockImplementation(() => {}),
      spyOn(logger, 'warn').mockImplementation(() => {}),
      spyOn(logger, 'error').mockImplementation(() => {}),
    ];
  });

  afterEach(async () => {
    for (const spy of loggerSpies) spy.mockRestore();
    loggerSpies = [];

    clearRegistry();
    await Bun.sleep(20);
  });

  it('refuses to spawn a replacement while the previous process is still exiting', async () => {
    const sessionId = 777;

    const oldProc = spawn(process.execPath, [
      '-e',
      "process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),200)); setInterval(()=>{},1000);",
    ]);
    expect(oldProc.pid).toBeDefined();

    registerProcess(oldProc.pid!, sessionId, oldProc as any);
    oldProc.on('exit', () => unregisterProcess(oldProc.pid!));

    const spawnFn = createPidCapturingSpawn(sessionId);

    expect(() => spawnFn({
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>process.exit(0),500)'],
      env: process.env,
    })).toThrow(/still exiting; retry spawn after exit/);

    expect(getActiveCount()).toBe(1);

    await Bun.sleep(300);
    expect(getActiveCount()).toBe(0);
  });

  it('allows a retry after the previous process has fully exited', async () => {
    const sessionId = 778;

    const oldProc = spawn(process.execPath, [
      '-e',
      "process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),120)); setInterval(()=>{},1000);",
    ]);
    expect(oldProc.pid).toBeDefined();

    registerProcess(oldProc.pid!, sessionId, oldProc as any);
    oldProc.on('exit', () => unregisterProcess(oldProc.pid!));

    const spawnFn = createPidCapturingSpawn(sessionId);

    expect(() => spawnFn({
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>process.exit(0),500)'],
      env: process.env,
    })).toThrow(/still exiting; retry spawn after exit/);

    await Bun.sleep(250);
    expect(getActiveCount()).toBe(0);

    const replacement = spawnFn({
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>process.exit(0),40)'],
      env: process.env,
    });

    expect(getActiveCount()).toBe(1);

    await Bun.sleep(120);
    expect(replacement.exitCode).not.toBeNull();
    expect(getActiveCount()).toBe(0);
  });
});
