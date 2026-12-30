import { TOOLS } from "./tools";
import type { ToolEvent } from "./run";

/**
 * An answer may not say that something was done when nothing was. The model writes the words; this compares them with what the tools
 * really did, and adds one plain line when they do not fit. It never changes the answer itself.
 */
const DID = "sent|scheduled|published|posted|created|saved|booked|updated|activated|switched on|set up|marked|recorded|added|cancelled|deleted|refunded|confirmed|reminded|arranged|launched";
const CLAIM = new RegExp(`\\b(?:i|we)(?:'ve| have| just| already| now)* (?:successfully )?(?:${DID})\\b|\\b(?:has|have) (?:now |just |already |been |successfully )*(?:been )(?:successfully )?(?:${DID})\\b|\\b(?:is|are) now (?:live|active|scheduled|sent|published|running)\\b`, "i");
/** "Not sent", "once it has been approved", or a question is not a claim. */
const HEDGE = /\b(not|n't|never|no|nothing|cannot|unless|until|once|if|when|after|before|would|could|should|will|can)\b|\?/i;
const quoted = (t: string) => t.replace(/```[\s\S]*?```/g, " ").replace(/^\s*>.*$/gm, " ").replace(/["“][^"”\n]{0,600}["”]/g, " ").replace(/<<customer text>>[\s\S]*?<<end>>/g, " ");

export function claimNote(text: string, events: Pick<ToolEvent, "tool" | "outcome">[]): string {
  const clean = quoted(text.replace(/’/g, "'")), said = clean.split(/(?<=[.!?])\s+|\n+/).some((s) => CLAIM.test(s) && !HEDGE.test(s)); if (!said) return "";
  const changes = events.filter((e) => TOOLS[e.tool]?.permission !== "read");
  if (changes.some((e) => e.outcome.status === "ok")) return "";
  // Records can also say that something was sent or paid earlier: an agent that looked it up is reporting, not claiming.
  if (!changes.length && events.some((e) => e.outcome.status === "ok") && !/\b(?:i|we)(?:'ve| have| just| already| now)* (?:successfully )?(?:\w+ )?(?:sent|scheduled|published|created|saved|booked|updated|activated|set up|marked|recorded|added|cancelled|deleted|refunded|confirmed|launched)\b/i.test(clean)) return "";
  return changes.some((e) => e.outcome.status === "needs_approval") ? "\n\n*Checked by Torch: this waits for your yes in Approvals. It has not happened yet.*" : "\n\n*Checked by Torch: nothing was saved, sent or changed for this answer.*";
}
