import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { mediaError } from "@/media/video";

const run = promisify(execFile), why = (p: Promise<unknown>) => p.then(() => "", mediaError);
it("says why a media program stopped, without the command and our file paths", async () => {
  const bad = await why(run("ffmpeg", ["-v", "error", "-i", "/home/secret-place/none.png", "-f", "null", "-"])); expect(bad).toMatch(/^It stopped with code \d+\. .*No such file/); expect(bad).not.toContain("secret-place"); expect(bad).not.toContain("Command failed");
  expect(await why(run("sleep", ["5"], { timeout: 50 }))).toBe("It took too long and was stopped."); expect(await why(run("sh", ["-c", "kill -9 $$"]))).toBe("The system stopped it (SIGKILL)."); expect(mediaError(new Error("No video stream found"))).toBe("No video stream found");
});
