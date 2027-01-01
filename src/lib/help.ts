/**
 * The help guide. Plain words, one job on each page. **Bold** is the exact text of a button, tab or field: a test looks each one up in the
 * app, so a renamed button cannot leave a wrong guide behind. Say nothing here that Torch does not do.
 */
export type Article = { id: string; title: string; group: string; /** Pages it is about, for "Help" on that page. */ pages: string[]; /** Other words people use for it. */ words: string; steps: string[]; good?: string[]; open?: { href: string; label: string }; /** Also useful to someone who sees only their own customers. */ staff?: boolean };
export const GROUPS = ["Start here", "Orders and money", "Customers and messages", "Your team", "Torch working for you", "When something is wrong"] as const;

export const ARTICLES: Article[] = [
  { id: "start", group: "Start here", title: "Set up your business", pages: ["/start"], words: "begin setup first steps new account register", open: { href: "/start", label: "Open Get ready" },
    steps: ["Open Get ready. It has three steps: what you sell, where customers pay, and your first invoice.", "Paste your price list, or type it. Tap **Read my list**, check it, and add it.", "Write your bank details and tap **Save, and remind customers for me**. Choose **Save without reminders** if you do not want reminders.", "Make your first invoice and share it on WhatsApp."],
    good: ["You can stop at any step and continue later.", "Torch sends nothing to your customers while you set up."] },
  { id: "list", group: "Start here", title: "Bring in your price list or customers", pages: ["/import", "/library"], words: "import excel csv upload contacts phone products items add many paste", open: { href: "/import", label: "Open Bring in lists" },
    steps: ["Open Bring in lists.", "Paste your list, or choose an Excel, CSV or phone contacts file.", "Tap **Read my list** and check what Torch understood. A price that is not clear is left empty for you.", "Save. Items and customers you already have are left alone, so using the same list twice is safe."],
    good: ["Bringing in customers sends them nothing. For offers, a customer must first agree to receive them."] },
  { id: "phone", group: "Start here", title: "Put Torch on your phone", pages: [], words: "install app android iphone home screen download", staff: true,
    steps: ["Open Torch in Chrome on an Android phone.", "Tap **Install app** at the top. If you do not see it, open the menu of Chrome and choose to add the page to your home screen.", "On an iPhone, open Torch in Safari, tap the share button and choose to add it to your home screen."],
    good: ["If the network drops while you type a reply or an order, Torch keeps your words on the phone until you are back."] },
  { id: "invoice", group: "Orders and money", title: "Send an invoice", pages: ["/money", "/start"], words: "bill customer receipt payment link quote charge", open: { href: "/money/new", label: "Make an invoice" },
    steps: ["Open Money and tap **New invoice**.", "Choose the customer, add the items and check the total.", "Tap **Save invoice**. Nothing is sent yet.", "Tap **Send to customer**, or **Get a link to share** to send it yourself on WhatsApp."],
    good: ["To let a customer pay bit by bit, open **Let the customer pay in parts**.", "You can still correct an invoice you sent. The customer sees the new one."] },
  { id: "paid", group: "Orders and money", title: "Record that a customer paid", pages: ["/money"], words: "payment transfer cash received confirm mark paid receipt alert", open: { href: "/money", label: "Open Money" },
    steps: ["First check that the money is really in your account. A screenshot is not proof.", "Open the invoice and find **Record cash or transfer**.", "Write the amount and tap **Record under my name**.", "The invoice shows what is still owed, or that it is paid."],
    good: ["Payments through your own Paystack account are confirmed by themselves.", "No agent can confirm a payment. Only you, your team or Paystack can."] },
  { id: "reminders", group: "Orders and money", title: "Get late customers to pay", pages: ["/money"], words: "debt owe overdue late remind chase unpaid", open: { href: "/money?view=late", label: "See late invoices" },
    steps: ["Open Money, then **Late**.", "Open an invoice and tap **Send a reminder now**.", "To let Torch do it, open **Payment settings** and tick **Remind customers about unpaid invoices**."],
    good: ["Automatic reminders need WhatsApp or email to be connected.", "**Find money** lists everyone it is worth writing to today."] },
  { id: "paystack", group: "Orders and money", title: "Let customers pay online", pages: ["/money"], words: "paystack card online key connect gateway", open: { href: "/money?view=settings", label: "Open payment settings" },
    steps: ["You need your own Paystack account. The money goes straight to you, not through Torch.", "In Paystack, copy your secret key.", "In Torch, open Money, then **Payment settings**, and paste it under **Secret key**. Never send this key to anyone, also not to support.", "Copy the address Torch shows into Paystack, so payments arrive by themselves."],
    good: ["Try it with a test key first. Test payments never count in your figures."] },
  { id: "order", group: "Orders and money", title: "Take an order", pages: ["/orders"], words: "order new delivery sell buy confirm rider", open: { href: "/orders/new", label: "Make an order" },
    steps: ["Open Orders and tap **New order**.", "Choose the customer and the items, then tap **Save order**.", "Send the summary. When the customer says yes, tap **Customer said yes** and the items are set aside.", "Tap **Mark as ready**, then **Mark as delivered** as the work moves on."],
    good: ["When a customer writes an order on WhatsApp, Torch prepares it for you on the Today page."] },
  { id: "counter", group: "Orders and money", title: "Sell at the counter", pages: ["/orders"], words: "shop walk in cash pos sale", open: { href: "/orders/sell", label: "Sell at the counter" },
    steps: ["Open Orders and tap **Sell at the counter**.", "Tap the items and choose how the customer paid.", "Save. The sale is paid and the stock goes down at once."] },
  { id: "stock", group: "Orders and money", title: "Keep count of your stock", pages: ["/stock"], words: "inventory quantity count goods cost low", open: { href: "/stock", label: "Open Stock" },
    steps: ["Open Stock and add an item with how many you have.", "Write what it costs you under **Cost to you**. Then Torch can show your real profit.", "When new goods come, open the item and choose **New stock came in**.", "Fill in **Low at**, and Torch tells you when to buy again."] },
  { id: "bills", group: "Orders and money", title: "Write down expenses and bills", pages: ["/money"], words: "expense spend cost rent supplier fuel light bill owe", open: { href: "/money?view=expenses", label: "Open expenses" },
    steps: ["Open Money, then **Expenses**.", "For money you already spent, fill in **Paid** and tap **Add expense**.", "For something you still have to pay, open **Add a bill**. Choose if it repeats, such as rent.", "When you have paid it, tap **I paid it today**."],
    good: ["Torch tells you two days before a bill is due. It never pays for you.", "Write money you take for yourself as \"Owner took out\", so it does not look like a cost."] },
  { id: "profit", group: "Orders and money", title: "See what you really earned", pages: ["/money"], words: "profit report gain loss month earn accountant tax", open: { href: "/money?view=report", label: "Open the report" },
    steps: ["Open Money, then **Report**. Only the owner sees it.", "It shows what you sold, collected, are owed, owe and earned, with every cost under it.", "Open **How this is counted** to see the rules.", "Print it, or download it for your accountant."],
    good: ["The report is only as true as what is written down. Add your expenses and the cost of your goods.", "Torch does not work out income tax."] },
  { id: "payroll", group: "Orders and money", title: "Pay your staff and your sellers", pages: ["/money"], words: "salary payslip wages commission advance deduct worker", open: { href: "/money?view=payroll", label: "Open payroll" },
    steps: ["Open Money, then **Payroll**, and add each person with their salary.", "Torch prepares every pay. Check it and approve it.", "Pay them yourself, then tap **I have paid them**.", "For people who earn from sales, use **Commission**."],
    good: ["Torch sends no money and does not work out tax or pension. Ask your adviser and add it as a deduction.", "Only the owner sees salaries."] },
  { id: "chats", group: "Customers and messages", title: "Answer your customers", pages: ["/messaging", "/today", "/crm"], words: "reply inbox whatsapp message chat respond", open: { href: "/messaging?tab=inbox", label: "Open the inbox" },
    steps: ["Open Today. Chats that wait for an answer are listed there, and so is work that Torch prepared.", "Read what Torch prepared under **Ready for your yes**. Tap to send it, **Edit** to change it, or **Not now** to leave it.", "To write yourself, open the chat in the **Inbox**."],
    good: ["WhatsApp lets a business write freely for 24 hours after the customer last wrote. After that, only wording that WhatsApp approved can be sent."] },
  { id: "whatsapp", group: "Customers and messages", title: "Connect WhatsApp", pages: ["/messaging"], words: "whatsapp connect number meta cloud api link business", open: { href: "/messaging", label: "Open Messages" },
    steps: ["You need a WhatsApp Business account at Meta and a phone number that is used for nothing else. Meta may ask to check your business first, which can take days.", "Open Messages, then **Channels**, and fill in the WhatsApp part with the details Meta gives you.", "Until then Torch works in simulation: nothing leaves Torch, and it says so on the page.", "You can still share invoices, orders and links yourself from your own WhatsApp."],
    good: ["This is the hardest step. Ask support to do it with you."] },
  { id: "auto", group: "Customers and messages", title: "Let Torch answer simple questions", pages: ["/messaging"], words: "automatic reply bot answer price address hours auto", open: { href: "/messaging?tab=care", label: "Open automatic answers" },
    steps: ["Open Messages, then **Replies and costs**.", "Under **Automatic answers on WhatsApp**, tick the questions Torch may answer, and write your address, hours and how to pay.", "Tap **Confirm and save**. Only the owner can do this.", "Write a question under **Try a question** to see the answer. Nothing is sent."],
    good: ["Complaints, refunds, discounts and payment problems always go to a person."] },
  { id: "sales", group: "Customers and messages", title: "Match customers with what you have", pages: ["/sales"], words: "property house car match looking for booking viewing visit appointment", open: { href: "/sales", label: "Open Sales" },
    steps: ["Open Sales and write what your business does. Tap **Prepare my sales**.", "Add your items with their details, or bring in a whole list.", "When a customer writes what they want, Torch finds what fits and prepares the message.", "You say yes, and it goes out."] },
  { id: "website", group: "Customers and messages", title: "Make a website", pages: ["/pages"], words: "site page web domain online form", open: { href: "/pages", label: "Open Websites" },
    steps: ["Open Websites and describe your business. Torch prepares the pages.", "Read every page and correct what is not right.", "Tap **Publish website**. You get an address you can share.", "If you own a domain, add it under **Your own domain**."] },
  { id: "my-customers", group: "Customers and messages", title: "Answer the customers given to you", pages: ["/mine"], words: "my customers chat reply staff give back", staff: true,
    steps: ["Your page lists only the customers that were given to you.", "Open one, read the chat and write your reply.", "If you cannot help, give the chat back and say why. A manager gets it."],
    good: ["Your own commission and payslips are on the same page, if the owner added you."] },
  { id: "people", group: "Your team", title: "Add people to your business", pages: ["/people"], words: "invite staff worker role permission access team member", open: { href: "/people", label: "Open People" },
    steps: ["Open People and write their email.", "Choose a role. **What each role can do** explains them on the same page.", "Tap **Create invitation** and send the link to them yourself. It works once, for 7 days."],
    good: ["Give someone who should see only their own customers the role **Own customers**.", "**Remove** ends their access at once."] },
  { id: "agents", group: "Torch working for you", title: "Give work to your agents", pages: ["/", "/missions", "/team", "/departments", "/workflows", "/builder"], words: "ai agent arena mission autonomy assistant talk ask", open: { href: "/", label: "Open the Arena" },
    steps: ["Open the Arena and write what you need, as you would to a person.", "For bigger work, start a mission with a goal. Your agents plan it and work on it.", "Under Team, choose how much each agent may do by itself.", "Look at what they earned you under Impact."],
    good: ["Agents need an AI model. Add one under AI Engine, with a limit on what it may cost.", "Agents cannot confirm a payment, change a price, give a discount or refund."] },
  { id: "birthdays", group: "Customers and messages", title: "Greet customers on their birthday", pages: ["/crm", "/workflows"], words: "birthday greeting celebrate wish happy date every year new year christmas", open: { href: "/workflows", label: "Open Workflows" },
    steps: ["Open a customer under CRM and tap **Birthday** to add the day and month. A list or phone contacts that hold birthdays fill them in for you.", "Open Workflows and take Birthday greetings from the ready-made ones.", "Change the words if you like, tap **Try it out**, then switch it on.", "On a birthday Torch asks for one yes before the greeting leaves. On other days it asks nothing.", "To stop being asked, the owner can switch on **Send without asking me** on that workflow."],
    good: ["Only customers who agreed to get your messages are greeted.", "For New Year or Christmas, let a workflow start **On a date**."] },
  { id: "studios", group: "Torch working for you", title: "Work in Growth Studio or Business Studio", pages: ["/settings"], words: "studio switch growth business menu change mode creator", open: { href: "/settings", label: "Open Settings" },
    steps: ["The owner of this installation turns the studios on with **Show two studios** in Settings.", "Choose Growth Studio to find ideas, build an audience and launch. Choose Business Studio for customers, sales and daily work.", "Switch at the top of any page. Your business, records and unfinished words stay the same.", "To skip the question after signing in, tick **Open the same one next time**."],
    },
  { id: "path", group: "Start here", title: "Start with no idea yet", pages: ["/start"], words: "no idea niche beginner discover direction first step path launch calendar stuck", open: { href: "/start", label: "Open Set up" },
    steps: ["Your path is in Growth Studio, under Discover. It needs the two studios to be switched on.", "Answer a few questions, or tap **Skip**. Then tick one direction, or two to combine.", "Do one small step a day. Write it on the page and tap **I did it**. Tap **I'm stuck** for another way in.", "**Choose another direction** keeps everything you did before. **Plan a launch** works backwards from a day you pick."],
    },
  { id: "shared-missions", group: "Torch working for you", title: "Follow one campaign from the offer to paid orders", pages: ["/launches"], words: "shared mission campaign offer leads refund margin marketer staff share promote", open: { href: "/launches", label: "Open Launches" },
    steps: ["First make a launch. Shared missions needs the two studios to be switched on; find it under Launchpad or Growth Board. Open it, write the sales you hope for and tap **Create mission**.", "Check the prices and costs, then tap **Approve the offer**. If a price or cost changes later, Torch pauses and asks again.", "Tap **Start mission**. People who join the waiting list are brought into Customers once each.", "See what came of it: paid orders, money given back, costs, and what is still missing."],
    good: ["To let someone who sees only their own customers help, tap **Share**. They see the price and the page, never your costs or sums.", "Starting a mission sends, posts and spends nothing."] },
  { id: "torchrise", group: "Torch working for you", title: "Wake up to a short briefing", pages: ["/briefing"], words: "alarm torchrise morning wake voice speak listen reminder snooze evening microphone", open: { href: "/briefing", label: "Open Briefing" },
    steps: ["TorchRise needs the two studios to be switched on. You find it beside Briefing. Choose the time and tap **Turn it on**.", "Tap **Send a test alarm**, lock your phone and see whether you hear it. For something you must not miss, set your phone's own alarm clock too.", "Ask **Why?** to hear where a number comes from. Type or tap **Talk** to set a reminder or keep a draft.", "**Pause** stops the mornings and evenings only. Your campaigns go on."],
    good: ["A locked phone shows no numbers or names.", "TorchRise never sends, publishes, pays or approves anything."] },
  { id: "approve", group: "Torch working for you", title: "Say yes or no to prepared work", pages: ["/approvals", "/today"], words: "approve decision reject allow permission", open: { href: "/approvals", label: "Open Decisions" },
    steps: ["Open Decisions. Each one shows exactly what will happen, to whom and what it costs.", "Tap **Approve**, **Ask for changes** or **Reject**.", "If something changes after your yes, the yes no longer counts and Torch asks again."] },
  { id: "by-itself", group: "Torch working for you", title: "Choose what Torch does by itself", pages: ["/today", "/orders"], words: "automatic automation switch follow up reminder off on", open: { href: "/today#by-itself", label: "Open the switches" },
    steps: ["Open Today and scroll to **What Torch does by itself**.", "Switch on what you want, such as **Follow up on orders**. The words of these messages are fixed.", "Switch it off again at any time.", "Birthday greetings have their own switch, **Send without asking me**, on their page under Workflows."],
    good: ["Everything that writes to customers by itself is off until the owner switches it on."] },
  { id: "stop", group: "When something is wrong", title: "Stop messages and posts now", pages: ["/settings", "/dashboard"], words: "emergency stop pause mistake wrong cancel halt", open: { href: "/messaging", label: "Open Messages" },
    steps: ["Open Messages, then **Channels**, and tap **Pause channel**. Nothing more goes out on it.", "Switch off the automatic work under **What Torch does by itself** on the Today page.", "Then write to support, and say what went out and when."],
    good: ["Messages from customers and payments keep coming in while a channel is paused."] },
  { id: "works", group: "When something is wrong", title: "Torch is slow or does not open", pages: ["/help"], words: "down offline broken status loading error page slow", staff: true,
    steps: ["Tap **Does Torch work right now?** on the Help page or the sign-in page. It says which part has a problem.", "If everything works there, check your own internet and open Torch again.", "Still not right? Write to support and say which page it was."],
    good: ["Torch makes a copy of everything each night.", "Work that waited goes on by itself when Torch works again."] },
  { id: "not-sent", group: "When something is wrong", title: "A message was not sent", pages: ["/messaging"], words: "failed error not delivered sending unclear problem", open: { href: "/messaging?tab=inbox", label: "Open the inbox" }, staff: true,
    steps: ["Open the chat. Under the message you see why it was not sent.", "If more than 24 hours passed since the customer wrote, WhatsApp does not allow a normal reply.", "If Torch says the result is not clear, ask the customer before you send it again. Torch never repeats such a message by itself."] },
  { id: "wrong-money", group: "When something is wrong", title: "The money figures look wrong", pages: ["/money"], words: "wrong amount mistake correct payment refund duplicate twice", open: { href: "/money", label: "Open Money" },
    steps: ["Look at **Needs you** in Money. A payment that does not fit an invoice waits there.", "A payment written down by mistake: open the invoice and tap **Entered by mistake**.", "Money given back: open the invoice and use **Record a refund**. Torch does not send the refund.", "A wrong expense: open **Expenses** and remove it."],
    good: ["Test invoices, quotes and drafts never count."] },
  { id: "password", group: "When something is wrong", title: "Forgot your password", pages: ["/settings"], words: "password login sign in cannot enter locked account", staff: true,
    steps: ["Write to support from the sign-in page and give the email you use. If no number is shown there, ask the person who gave you Torch.", "You get a link that works once, within 24 hours.", "Choose a new password. Every phone and computer is then signed out."],
    good: ["Support never asks for your password."] },
  { id: "data", group: "When something is wrong", title: "Download or delete your information", pages: ["/settings", "/crm"], words: "export backup privacy delete erase leave copy data", open: { href: "/settings", label: "Open Settings" },
    steps: ["Open Settings and tap **Download everything**. The file holds your customers' details, so keep it safe.", "To delete one customer, open them under Customers and tap **Erase contact**.", "To delete the whole business, use the last part of Settings. This cannot be undone."],
    good: ["Downloading works on every plan, also after it ended."] },
  { id: "privacy", group: "When something is wrong", title: "Keep customer information safe", pages: ["/settings", "/crm"], words: "privacy policy notice law ndpa retention old chats delete clean data protection", open: { href: "/settings/data", label: "Open customer information" },
    steps: ["Open Settings, then **Open customer information**.", "Tap **Switch on clean-up** to let Torch remove old chats and pictures. It starts after 7 days.", "Under **Privacy page for your customers**, read the text and tap **Publish**. Your invoices then link to it."],
    good: ["Orders, invoices and payments are never cleaned up."] },
  { id: "plan", group: "When something is wrong", title: "Your plan and paying for Torch", pages: ["/plan"], words: "subscription price cost billing cancel renew upgrade expired", open: { href: "/plan", label: "Open Plan" },
    steps: ["Open Plan to see what you use, what it costs and until when it is paid.", "Choose another plan there, or tap **Stop my plan**."],
    good: ["When a plan ends, new work stops. You still see everything, finish open orders and record payments, and you can still write to support."] },
];

const STOP = new Set("a an the i my me we you your it is are be to of in on for and or do does did can could how what when where why who with from at by this that not no if so please help want need make get torch".split(" "));
const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") || w;
const wordsOf = (t: string) => [...new Set((t.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem))];
const INDEX = ARTICLES.map((a) => ({ a, title: wordsOf(a.title), words: wordsOf(a.words), text: wordsOf([...a.steps, ...(a.good ?? [])].join(" ")) }));
/** Finds help by words, without a model. The best first; nothing when nothing fits. */
export function findHelp(text: string, o: { staff?: boolean; max?: number } = {}): Article[] {
  const ask = wordsOf(text.slice(0, 2000)), hit = (l: string[], w: string) => l.some((x) => x === w || (w.length > 3 && x.length > 3 && (x.startsWith(w) || w.startsWith(x))));
  return INDEX.filter((x) => !o.staff || x.a.staff).map((x) => ({ a: x.a, n: ask.reduce((n, w) => n + (hit(x.title, w) ? 5 : 0) + (hit(x.words, w) ? 3 : 0) + (hit(x.text, w) ? 1 : 0), 0) })).filter((x) => x.n >= 3).sort((p, q) => q.n - p.n).slice(0, o.max ?? 8).map((x) => x.a);
}
/** Help for one page, taken from an address that anyone could have typed. */
export function helpFor(path: string | undefined, staff = false) {
  const p = (path ?? "").split(/[?#]/)[0]!; if (!/^\/[a-z/-]{0,60}/.test(p)) return [];
  return ARTICLES.filter((a) => (!staff || a.staff) && a.pages.some((x) => (x === "/" ? p === "/" : p === x || p.startsWith(`${x}/`))));
}
export const plainStep = (s: string) => s.replace(/\*\*/g, "");
