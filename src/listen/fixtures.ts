import type { Claim, Seen, Watch } from "./rules";

/** Made-up examples, one or more for each of the ten jobs. They are marked as simulated wherever they appear and can never be answered. */
export const EXAMPLE: { brand: string; objective: string; success: string; watch: Watch; claims: Claim[] } = {
  brand: "TorchForge", objective: "Find developers who struggle with repeated prompts and interrupted coding sessions.", success: "First verified task in a new installation",
  watch: { aliases: ["Torch Forge"], competitors: ["RustyFiles"], keywords: ["coding agent", "continue", "checkpoint", "usage limit", "context"], exclude: ["giveaway"], audience: ["developer", "developers", "startup"] },
  claims: [{ text: "saves a checkpoint after every passing test", proof: "https://example.test/checkpoint-demo" }, { text: "resumes automatically after a usage reset", proof: "" }],
};
const ago = (today: string, n: number) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
export const examples = (today: string): (Seen & { meant: string })[] => {
  const s = (meant: string, o: Partial<Seen> & { title: string }): Seen & { meant: string } => ({ body: "", url: null, place: "", kind: "post", numbers: null, published_on: ago(today, 3), how: "simulated", ...o, meant });
  return [
    s("opportunity", { title: "How can I stop typing continue all day?", body: "I am a developer and my coding agent stops every few minutes. I lose the context and type continue again. How do you avoid this?", url: "https://forum.example.test/t/1" }),
    s("trend", { title: "Hit the usage limit again", body: "Third time this week that the usage limit ended my session in the middle of a task.", url: "https://forum.example.test/t/2", published_on: ago(today, 1) }),
    s("trend", { title: "Usage limit during a release", body: "The usage limit came while we shipped. We finished by hand the next morning.", url: "https://blog.example.test/limit", published_on: ago(today, 2) }),
    s("trend", { title: "Planning around the usage limit", body: "I now split my day around the usage limit, which feels wrong for a tool I pay for.", url: "https://notes.example.test/3", published_on: ago(today, 4) }),
    s("competitor", { title: "RustyFiles 2.0 is out", body: "RustyFiles changed its price to a monthly plan and added a side panel.", url: "https://news.example.test/rusty" }),
    s("influencer", { title: "I compared four coding tools on one bug", body: "A creator runs the same bug through four tools and shows the test results side by side.", url: "https://video.example.test/w/9", kind: "creator" }),
    s("github", { title: "checkpoint-runner v1.4", body: "Release notes: saves a checkpoint between steps.", url: "https://github.com/example-test/checkpoint-runner/releases/1", kind: "release" }),
    s("reddit", { title: "What do you use to keep context between sessions?", body: "Asking other developers here. What do you use to keep the context of a coding agent between sessions?", url: "https://www.reddit.com/r/exampletest/comments/abc/context" }),
    s("viral", { title: "One task, two screens, one clock", body: "A short recording of the same task done twice, with a clock in the corner.", url: "https://video.example.test/w/10", kind: "creator", numbers: { views: 48_000, usual: 6_000 } }),
    s("brand", { title: "Has somebody tried TorchForgee?", body: "Saw the name somewhere and could not find more about it than a page and a short text that explains the idea.", url: "https://forum.example.test/t/4" }),
    s("reputation", { title: "Torch Forge lost my last step", body: "Torch Forge crashed and lost my last step. The rest of the project was fine.", url: "https://forum.example.test/t/5" }),
    s("conversion", { title: "Visitors from the walkthrough", body: "Counted by hand from our own page.", kind: "numbers", numbers: { visitors: 200, activated: 12 } }),
  ];
};
