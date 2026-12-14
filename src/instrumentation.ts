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
  }
}
