import { parseCrontab } from "graphile-worker";
import { expect, it } from "vitest";
import { crontab, taskList } from "@/worker/tasks";

/** One line the worker cannot read stops the whole worker, and with it everything Torch does by itself. */
it("every scheduled job can be read by the worker and exists", () => {
  const jobs = parseCrontab(crontab); expect(jobs).toHaveLength(crontab.split("\n").length); expect(jobs.map((j) => j.task).filter((t) => !(t in taskList))).toEqual([]);
});
