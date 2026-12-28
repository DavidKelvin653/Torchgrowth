import type { Role } from "./roles";

/**
 * Guided lessons on the real pages: the page goes dim, one button or field is lit, and the lesson goes on when the person has used it.
 * It never taps, types, saves or sends anything itself. Say so in the text when a step makes something real.
 */
export type Find = { kind: "button" | "field" | "heading"; /** The exact words on the page, or a pattern when they change. */ text: string | RegExp };
export type Step = { /** The page; a star at the end means any page below it. */ on: string; find?: Find; do?: "tap" | "fill" | "look"; title: string; text: string };
export type Lesson = { id: string; title: string; about: string; /** Where it begins. */ href: string; need: Role; end: string; steps: Step[] };

const tap = (on: string, text: string | RegExp, title: string, say: string): Step => ({ on, find: { kind: "button", text }, do: "tap", title, text: say });
const fill = (on: string, text: string, title: string, say: string): Step => ({ on, find: { kind: "field", text }, do: "fill", title, text: say });
const look = (on: string, kind: Find["kind"], text: string | RegExp, title: string, say: string): Step => ({ on, find: { kind, text }, do: "look", title, text: say });

export const LESSONS: Lesson[] = [
  { id: "overview", title: "Meet your agents", about: "Five stops that show how you and your agents work together.", href: "/dna", need: "viewer", end: "Your agents work for you. You decide.", steps: [
    { on: "/dna", title: "Tell your agents about the business", text: "Answer a few questions. Confirmed facts guide everything they do." },
    { on: "/team", title: "Choose how much they may do alone", text: "Start with Operator. Spending and messaging people always need you." },
    { on: "/opportunities", title: "See what they find", text: "Opportunities are ranked by evidence. Each comes with prepared work." },
    { on: "/approvals", title: "You decide", text: "Approve, ask for changes or reject. Approving runs exactly what is shown." },
    { on: "/impact", title: "Check what it earned", text: "Impact shows revenue, costs and what can be traced to your work." } ] },
  { id: "start", title: "Set up your business", about: "From your price list to an invoice you can share.", href: "/start", need: "manager", end: "Your business is ready to be paid.", steps: [
    fill("/start", "Paste your price list", "What do you sell?", "Type or paste one item on each line, with its price. For example: Ankara gown 45,000"),
    tap("/start", "Read my list", "Let Torch read it", "Tap here. Nothing is saved yet."),
    tap("/start", /^Save \d+ items?$/, "Check it, then save", "Correct a name or a price if it is wrong. Then tap here."),
    fill("/start", "Bank", "Where do customers pay?", "Write the name of your bank."),
    fill("/start", "Account number", "Your account number", "Customers see it on every invoice, so check each digit."),
    fill("/start", "Name on the account", "The name on the account", "Write it exactly as your bank shows it."),
    tap("/start", "Save, and remind customers for me", "Save it", "Torch then also reminds customers about payment, once WhatsApp or email is connected. The other button saves without reminders."),
    fill("/start", "Customer's name", "Your first invoice", "Choose a real customer, or use your own name to try it. This makes a real invoice."),
    fill("/start", "Their WhatsApp number", "Their number", "For example 0803 000 0000"),
    look("/start", "field", "What are they buying?", "Choose the item", "The price fills in by itself. You can change it."),
    tap("/start", /^Make the invoice/, "Make the invoice", "Torch does not send it. You share it yourself."),
    look("/start", "button", "Share on WhatsApp", "Share it when you want", "This opens your own WhatsApp with the message written. Nothing goes out until you send it there.") ] },
  { id: "invoice", title: "Send an invoice", about: "Practise with a test invoice that never counts in your figures.", href: "/money", need: "manager", end: "You can now invoice a customer and record what they pay.", steps: [
    tap("/money", "New invoice", "Start here", "Tap the button to make an invoice."),
    fill("/money/new", "Customer", "Who is it for?", "Choose a customer, or New customer."),
    fill("/money/new", "Name", "Their name", "For practice, use your own name."),
    fill("/money/new", "WhatsApp number", "Their number", "For practice, use your own number."),
    fill("/money/new", "Item 1", "What are they buying?", "Write the item. Items you saved are suggested."),
    fill("/money/new", "Price each", "The price", "For example 12,500"),
    fill("/money/new", "This is a test. It takes only test payments and is left out of your figures.", "Make it a practice invoice", "Tick this while you learn. Leave it empty for a real customer."),
    tap("/money/new", "Save invoice", "Save it", "Nothing is sent yet."),
    tap("/money/*", "Get a link to share", "Get the link", "This gives you a link. Send to customer would send it for you."),
    look("/money/*", "button", "Record cash or transfer", "When they have paid", "Check your bank first. Then tap this and write the amount. A screenshot is not proof.") ] },
  { id: "order", title: "Take an order", about: "Practise with an order that changes no stock and no sales. You need one saved customer.", href: "/orders", need: "manager", end: "You can now take an order and follow it to delivery.", steps: [
    tap("/orders", "New order", "Start here", "Tap the button to write down an order."),
    fill("/orders/new", "Customer", "Who is buying?", "Choose the customer."),
    look("/orders/new", "field", "Item 1", "Choose the item", "Pick from your stock, or keep Something else and write it."),
    fill("/orders/new", "Name of item 1", "What is it?", "Write the item."),
    fill("/orders/new", "Price each", "The price", "For example 12,500"),
    fill("/orders/new", "Practice order: no stock or sales change", "Make it a practice order", "Tick this while you learn."),
    tap("/orders/new", "Save order", "Save it", "Nothing is sent yet."),
    look("/orders/*", "button", "Send summary to confirm", "Ask the customer to confirm", "For a real order, this sends the summary. When they say yes, their items are set aside.") ] },
  { id: "bills", title: "Write down an expense", about: "Use something you really paid for. You can remove it again.", href: "/money?view=expenses", need: "manager", end: "Expenses you write down make your profit true.", steps: [
    fill("/money", "Amount (₦)", "How much did you pay?", "Use a real expense, for example fuel you bought today. It counts in your figures."),
    fill("/money", "What for", "What was it for?", "Choose a kind, or write your own."),
    tap("/money", "Add expense", "Save it", "It is taken off what you earned this month.") ] },
  { id: "by-itself", title: "Let Torch do the work", about: "Where prepared work waits, and what Torch may do alone.", href: "/today", need: "viewer", end: "Switch on what you want. You can switch it off at any time.", steps: [
    look("/today", "heading", "Today", "Start your day here", "Chats, orders and money that need you are on this page."),
    look("/today", "heading", "Ready for your yes", "Work Torch prepared", "Read it, then tap to send it, change it or leave it."),
    look("/today", "heading", "What Torch does by itself", "Your switches", "Each one is off until the owner switches it on. The words of these messages are fixed.") ] },
];
export const lessonOf = (id: string | null | undefined) => LESSONS.find((l) => l.id === id);
export const isOn = (path: string, on: string) => (on.endsWith("/*") ? path.startsWith(on.slice(0, -1)) && path.length > on.length - 1 : path === on);

/**
 * Which step to show. The page decides, not a counter: a step whose button is gone (already done, or not needed here) gives way to the next
 * one that is on the page, and a save that was refused shows its button again. Null while the page is still changing.
 */
export function pick(steps: Step[], at: number, there: (n: number) => boolean, waited: boolean): number | null {
  if (there(at)) return at; if (!waited) return null;
  for (let n = at + 1; n < steps.length; n++) if (there(n)) return n;
  for (let n = at - 1; n >= 0; n--) if (there(n)) return n;
  return null;
}
