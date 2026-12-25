import fs from "node:fs";
import os from "node:os";
import { stripVTControlCharacters } from "node:util";
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/** Keeps every browser failure with its full error, on this machine only. Rare failures are otherwise lost with the terminal. */
export default class KeepFailures implements Reporter {
  private server: string[] = [];
  onStdErr(chunk: string | Buffer) { this.server.push(String(chunk)); if (this.server.length > 60) this.server.shift(); }
  onTestEnd(test: TestCase, r: TestResult) {
    if (r.status === test.expectedStatus) return;
    fs.mkdirSync("data", { recursive: true });
    fs.appendFileSync("data/e2e-failures.log", stripVTControlCharacters(`\n=== ${new Date().toISOString()} ${test.title}\n${r.status} after ${r.duration} ms (try ${r.retry + 1}), load ${os.loadavg().map((x) => x.toFixed(1)).join(" ")}, free ${Math.round(os.freemem() / 1048576)} MB\n${r.errors.map((e) => e.stack ?? e.message ?? "").join("\n")}\n--- last words of the server\n${this.server.join("").slice(-4000)}\n`));
  }
}
