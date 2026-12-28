import type { Instrumentation } from "next";

/** Runs once when the server starts: refuse to boot with an invalid or insecure production config. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { env } = await import("./lib/env");
    try {
      env();
    } catch (e) {
      console.error(`[torch-growth] ${(e as Error).message}`);
      process.exit(1);
    }
    // The website looks after the worker: a worker that stopped cannot send an alert about itself.
    if (process.env.NODE_ENV === "production") {
      let minute = 0;
      setInterval(() => {
        void import("./ops/health").then((h) => h.watchWorker()).catch(() => undefined);
        void import("./ops/storage").then((s) => s.webMinute(++minute % 30 === 0)).catch(() => undefined);
      }, 60_000).unref();
    }
  }
}

/** A page that broke. Only its pattern is kept (/i/[token]), never the address somebody opened. */
export const onRequestError: Instrumentation.onRequestError = async (e, _request, ctx) => {
  if (process.env.NEXT_RUNTIME === "nodejs") await (await import("./ops/errors")).remember(`page ${ctx.routePath}`, e);
};
