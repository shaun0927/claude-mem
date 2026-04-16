import { describe, it, expect, beforeEach, afterEach, spyOn, mock } from 'bun:test';
import { logger } from '../../src/utils/logger.js';
import { SessionRoutes } from '../../src/services/worker/http/routes/SessionRoutes.js';

describe('SessionRoutes overlap-spawn retry handling', () => {
  let loggerSpies: ReturnType<typeof spyOn>[] = [];

  beforeEach(() => {
    loggerSpies = [
      spyOn(logger, 'info').mockImplementation(() => {}),
      spyOn(logger, 'debug').mockImplementation(() => {}),
      spyOn(logger, 'warn').mockImplementation(() => {}),
      spyOn(logger, 'error').mockImplementation(() => {}),
    ];
  });

  afterEach(() => {
    for (const spy of loggerSpies) spy.mockRestore();
    loggerSpies = [];
  });

  it('keeps pending work and schedules crash recovery when replacement spawn is deferred', async () => {
    const markFailed = mock(() => 0);
    const getPendingCount = mock(() => 1);

    const sdkAgent = {
      startSession() {
        return Promise.reject(new Error('Existing process 999 for session 123 is still exiting; retry spawn after exit'));
      }
    };

    const session = {
      sessionDbId: 123,
      abortController: new AbortController(),
      conversationHistory: [],
      currentProvider: null,
      lastGeneratorActivity: Date.now(),
      generatorPromise: null as Promise<unknown> | null,
      consecutiveRestarts: 0,
    };

    const sessionManager = {
      getPendingMessageStore() {
        return {
          getPendingCount,
          markSessionMessagesFailed: markFailed,
        };
      },
      getSession() { return session; },
      removeSessionImmediate() {},
    };

    const routes = new SessionRoutes(
      sessionManager as any,
      { getSessionStore() { return { db: { prepare() { return { get() { return undefined; } }; } } }; } } as any,
      sdkAgent as any,
      {} as any,
      {} as any,
      {} as any,
      { broadcastProcessingStatus() {} } as any,
    );

    const originalSetTimeout = globalThis.setTimeout;
    (globalThis as any).setTimeout = ((_fn: (...args: any[]) => void, _ms?: number) => 1) as any;

    try {
      (routes as any).startGeneratorWithProvider(session, 'claude', 'test');
      const runPromise = session.generatorPromise!;
      await runPromise;

      expect(markFailed).not.toHaveBeenCalled();
      expect(getPendingCount).toHaveBeenCalled();
      expect((routes as any).crashRecoveryScheduled.has(123)).toBe(true);
    } finally {
      (globalThis as any).setTimeout = originalSetTimeout;
    }
  });
});
