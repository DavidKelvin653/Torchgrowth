import { describe, expect, it } from "vitest";
import { dayOf, meant, promiseIn } from "@/rise/promise";
import { notEcho } from "@/app/(app)/rise/voice";

const today = "2027-01-06"; // a Wednesday
describe("goals and tasks in spoken sentences", () => {
  it.each([
    ["Add a task to call Bola tomorrow", { do: "add", kind: "task", text: "Call Bola", due: "2027-01-07", sure: true }],
    ["Stop, please just add a task: call the printer tomorrow", { do: "add", kind: "task", text: "Call the printer", due: "2027-01-07", sure: true }],
    ["please add milk to my list", { do: "add", kind: "task", text: "Milk", due: null, sure: true }],
    ["My goal is to get 20 orders a month", { do: "add", kind: "goal", text: "Get 20 orders a month", due: null, sure: true }],
    ["I'll finish the flyer by Friday", { do: "add", kind: "task", text: "Finish the flyer", due: "2027-01-08", sure: false }],
    ["I’m going to post a photo today.", { do: "add", kind: "task", text: "Post a photo", due: "2027-01-06", sure: false }],
    ["mark the flyer as done", { do: "done", what: "the flyer" }], ["I finished the flyer today", { do: "done", what: "the flyer" }],
    ["drop the flyer", { do: "drop", what: "the flyer" }], ["Move the flyer to Monday", { do: "later", what: "the flyer", due: "2027-01-11" }],
    ["What is on my list?", { do: "list", kind: "task" }], ["what are my goals", { do: "list", kind: "goal" }], ["How am I doing?", { do: "progress" }], ["What should I focus on", { do: "advice" }],
  ])("%s", (s, want) => expect(promiseIn(s, today)).toEqual(want));
  it.each(["remind me to call Bola at 9", "why", "I will be there", "move it to 10", "pay the supplier", "yes", "I am tired", "stop"])("leaves “%s” to the other rules", (s) => expect(promiseIn(s, today)).toBeNull());
  it("takes a named weekday as the next one, never today", () => { expect(dayOf("wednesday", today).due).toBe("2027-01-13"); expect(dayOf("this week", today).due).toBe("2027-01-10"); });
  it("asks when several fit, and finds nothing rather than guessing", () => { const l = [{ text: "Call Bola" }, { text: "Call Ada" }, { text: "Finish the flyer" }]; expect(meant(l, "call")).toHaveLength(2); expect(meant(l, "call ada")).toEqual([l[1]]); expect(meant(l, "the invoice")).toEqual([]); });
});
describe("talking over Torch", () => {
  const spoken = "Today you wanted to do this: call Bola. What would make it easier?";
  it("leaves out its own voice and keeps the person's words", () => { expect(notEcho("today you wanted to do this call Bola", spoken)).toBe(""); expect(notEcho("today you wanted move that until tomorrow", spoken)).toBe("move that until tomorrow"); expect(notEcho("call um", spoken)).toBe(""); });
  it("lets one clear word stop it", () => { expect(notEcho("wanted to stop", spoken).trim()).toBe("stop"); });
});
