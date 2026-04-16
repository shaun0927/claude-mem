import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { logger } from '../../src/utils/logger.js';
import { SessionRoutes } from '../../src/services/worker/http/routes/SessionRoutes.js';

describe('SessionRoutes abort-controller scoping', () => {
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

  it('does not schedule crash recovery when the run-local controller was intentionally aborted', async () => {
    let rejectRun: ((error?: unknown) => void) | null = null;

    const sdkAgent = {
      startSession() {
        return new Promise((_resolve, reject) => {
          rejectRun = reject;
        });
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
          getPendingCount() { return 1; },
          markSessionMessagesFailed() { return 0; },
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

    const originalController = session.abortController;
    const originalSetTimeout = globalThis.setTimeout;
    (globalThis as any).setTimeout = ((_fn: (...args: any[]) => void, _ms?: number) => 1) as any;

    try {
      (routes as any).startGeneratorWithProvider(session, 'claude', 'test');
      const runPromise = session.generatorPromise!;

      session.abortController = new AbortController();
      originalController.abort();
      rejectRun?.(new Error('Process terminated with signal SIGTERM'));

      await runPromise;
      expect((routes as any).crashRecoveryScheduled.has(123)).toBe(false);
    } finally {
      (globalThis as any).setTimeout = originalSetTimeout;
    }
  });
});
