export function shutdownSettings() {
  const setting = (name: string, fallback: number, minimum: number) => {
    const n = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(n) || n < minimum || n > 600000)
      throw new Error(`${name} is outside the supported millisecond range`);
    return n;
  };
  return {
    delayMs: setting("SHUTDOWN_DELAY_MS", 0, 0),
    timeoutMs: setting("SHUTDOWN_TIMEOUT_MS", 25000, 1),
  };
}
export function createShutdown(
  app: { beginDrain(): void; close(): Promise<unknown> },
  options: { delayMs: number; timeoutMs: number },
  forceExit: () => void,
) {
  let closing: Promise<void> | undefined;
  return () =>
    (closing ??= (async () => {
      app.beginDrain();
      const deadline = setTimeout(
        forceExit,
        options.delayMs + options.timeoutMs,
      );
      deadline.unref();
      try {
        if (options.delayMs)
          await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        await app.close();
      } finally {
        clearTimeout(deadline);
      }
    })());
}
