import type { DefinitionT, Step } from "./definition";

/** Ready-made workflows. Each becomes a normal draft: the owner looks at it, tries it and switches it on. */
export type Starter = { id: string; name: string; about: string; definition: DefinitionT };
const limits = { steps: 100, tokens: 50_000, runsPerDay: 50 }, step = <S extends Step>(s: S) => s;
export const STARTERS: Starter[] = [
  { id: "week", name: "Monday plan", about: "Every Monday morning: what is late, what is unpaid and what to do first.", definition: { goal: "Start the week with a clear plan", agent: "commander", trigger: { kind: "schedule", time: "07:40", days: [1] }, limits, onFail: [], steps: [
    step({ id: "look", title: "Look at the business", kind: "parallel", branches: [
      [{ id: "orders", title: "Open orders", kind: "tool", tool: "orders_list", input: {}, retries: 2, onError: "continue" }], [{ id: "money", title: "Money this month", kind: "tool", tool: "money_overview", input: {}, retries: 2, onError: "continue" }], [{ id: "stock", title: "What runs out", kind: "tool", tool: "stock_to_reorder", input: {}, retries: 2, onError: "continue" }]] }),
    step({ id: "plan", title: "Write the plan", kind: "agent", task: "Write a plan for this week in at most five short lines. Start with what is late or unpaid. Orders: {{steps.orders}}\nMoney: {{steps.money}}\nStock: {{steps.stock}}", answer: "text", retries: 1, onError: "stop" }),
    step({ id: "read", title: "You read the plan", kind: "ask", question: "{{steps.plan.text}}", hours: 72, onNo: "go" })] } },
  { id: "form", name: "Answer a new form", about: "When someone fills in a form: writes a suggested answer and asks you.", definition: { goal: "Nobody who asks waits long", agent: "sales", trigger: { kind: "event", event: "form_submitted" }, limits, onFail: [], steps: [
    step({ id: "real", title: "Is this a real enquiry?", kind: "agent", task: "Is this a real enquiry from a possible customer, and not an advertisement or a test? {{trigger.answers}}", answer: "yesno", retries: 1, onError: "stop" }),
    step({ id: "check", title: "Only real enquiries", kind: "if", left: "{{steps.real.yes}}", op: "is", right: "true", then: [
      { id: "draft", title: "Write an answer", kind: "agent", task: "Write a short, friendly answer to this enquiry. Use only facts you know about the business and ask one question that helps to go on: {{trigger.answers}}", answer: "text", retries: 1, onError: "stop" },
      { id: "show", title: "You decide", kind: "ask", question: "A new enquiry came in. Suggested answer:\n{{steps.draft.text}}", hours: 72, onNo: "go" }], else: [{ id: "end", title: "Not an enquiry", kind: "stop", reason: "Not a real enquiry" }] })] } },
  { id: "thanks", name: "After delivery", about: "Two days after a delivery: checks whether the customer wrote, and prepares a kind question.", definition: { goal: "Happy customers who come back", agent: "support", trigger: { kind: "event", event: "order_delivered" }, limits, onFail: [], steps: [
    step({ id: "reply", title: "Wait for a message", kind: "listen", event: "message_received", contact: "{{trigger.contactId}}", hours: 48 }),
    step({ id: "quiet", title: "Did the customer write?", kind: "if", left: "{{steps.reply.arrived}}", op: "is", right: "true", then: [{ id: "talked", title: "Already talking", kind: "stop", reason: "The customer wrote by themselves" }], else: [
      { id: "words", title: "Write a question", kind: "agent", task: "Write one short, warm message that asks {{trigger.customer}} whether everything about order {{trigger.number}} is fine. No offer and no discount.", answer: "text", retries: 1, onError: "stop" },
      { id: "you", title: "You send it", kind: "ask", question: "Order {{trigger.number}} was delivered two days ago. You could write:\n{{steps.words.text}}", hours: 72, onNo: "go" }] })] } },
  { id: "birthday", name: "Birthday greetings", about: "Every morning: finds customers whose birthday it is and asks for one yes before the greeting goes out by email. On other days nothing happens. The owner can let it go out without asking. No AI.", definition: { goal: "Nobody's birthday is forgotten", agent: "mail", trigger: { kind: "schedule", time: "09:00", days: [1, 2, 3, 4, 5, 6, 7] }, limits, onFail: [], steps: [
    step({ id: "greet", title: "Send the greeting", kind: "tool", tool: "mail_send_group", input: { name: "Birthday greeting", rules: { birthdayOn: "today" }, subject: "Happy birthday, {{first_name|there}}!", body: "Dear {{first_name|there}},\n\nHappy birthday from all of us! We wish you joy, good health and a wonderful year ahead.\n\nThank you for being our customer." }, retries: 0, onError: "stop" })] } },
];
