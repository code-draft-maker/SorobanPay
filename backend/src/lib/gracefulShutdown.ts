import type { Server } from 'node:http';

/** Idempotently stop accepting HTTP work, drain in-flight requests, then close dependencies. */
export function createGracefulShutdown(
  server: Server,
  closeDependencies: () => Promise<void>,
  timeoutMs = 10_000,
  log: (message: string) => void = (message) => console.info(message),
): () => Promise<void> {
  let shutdown: Promise<void> | null = null;
  return () => shutdown ??= (async () => {
    log('shutdown started; draining HTTP requests');
    let timedOut = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      new Promise<void>((resolve) => server.close(() => resolve())),
      new Promise<void>((resolve) => { timeout = setTimeout(() => { timedOut = true; resolve(); }, timeoutMs); }),
    ]);
    if (timeout) clearTimeout(timeout);
    if (timedOut) {
      log('shutdown drain deadline reached; closing remaining HTTP connections');
      server.closeAllConnections?.();
    }
    await closeDependencies();
    log('shutdown complete');
  })();
}
