/** Goals, roles and skills in fixed words. The roles and first tasks are Torch's own starting points, not a statement about any labour market. */
export const GOALS = [
  { id: "work", label: "Find a job or internship", path: false }, { id: "influence", label: "Build my professional name", path: false }, { id: "clients", label: "Attract clients for my skill", path: false }, { id: "authority", label: "Become known in my field", path: false }, { id: "explore", label: "Explore what suits me", path: false },
  { id: "income", label: "Earn something extra", path: true }, { id: "creator", label: "Become a creator", path: true }, { id: "product", label: "Launch a product", path: true }, { id: "business", label: "Grow a business", path: true },
] as const;
export const CAREER_GOALS = ["work", "influence", "clients", "authority", "explore"] as const;
export type Goal = (typeof CAREER_GOALS)[number];

export const LIKES = { build: "Making things work", look: "Making things look good", write: "Writing and explaining", people: "Helping people", sell: "Convincing people", numbers: "Numbers and patterns", order: "Keeping things in order", teach: "Teaching" } as const;
export type Like = keyof typeof LIKES;

/** Name, other words for it in a vacancy, and one small exercise that leaves something to show. */
const S: [string, string[], string][] = [
  ["HTML and CSS", ["html", "css", "tailwind"], "Rebuild one page of a shop you like, so that it also fits a small phone."],
  ["JavaScript", ["javascript", "js", "es6"], "Make a page that adds up an order and shows the total."],
  ["TypeScript", ["typescript", "ts"], "Move one small JavaScript file to TypeScript and note which mistakes it found."],
  ["React", ["react", "reactjs", "react.js", "next.js", "nextjs"], "Build a to-do list that remembers its items after a reload."],
  ["Python", ["python", "django", "flask"], "Write a small program that reads a file of sales and prints the total for each day."],
  ["SQL", ["sql", "postgresql", "postgres", "mysql"], "Make a table of ten orders and answer three questions about it with queries."],
  ["Git", ["git", "github", "gitlab", "version control"], "Put a small project online with five commits that each say what changed."],
  ["APIs", ["api", "apis", "rest"], "Show today's weather on a page with a free public service."],
  ["Testing", ["testing", "unit tests", "test cases", "qa", "quality assurance"], "Write ten test cases for a sign-up form and note what you found."],
  ["Bug reports", ["bug report", "bug reports", "jira"], "Write one clear bug report: steps, what you expected, what happened."],
  ["Excel or Sheets", ["excel", "spreadsheet", "spreadsheets", "google sheets"], "Turn a messy list of 50 sales into a table with totals for each month."],
  ["Data cleaning", ["data cleaning", "data quality"], "Take a public data file, fix its mistakes and write down each fix."],
  ["Dashboards", ["dashboard", "dashboards", "power bi", "tableau", "looker"], "Show three numbers a shop owner needs on one page."],
  ["Statistics", ["statistics", "statistical"], "Compare two groups in a public data file and say what you cannot conclude."],
  ["Figma", ["figma", "adobe xd", "sketch"], "Design the three screens of a booking, from start to finish."],
  ["User research", ["user research", "usability", "user interviews", "ux research"], "Watch three people use an app and write down where they stop."],
  ["Graphic design", ["graphic design", "photoshop", "illustrator", "canva", "branding"], "Make a flyer for a real event in two sizes."],
  ["Typography", ["typography", "layout"], "Set the same short text in three ways and say which reads best."],
  ["Copywriting", ["copywriting", "copywriter", "copy"], "Write three openings for the same product, each for another reader."],
  ["Editing", ["editing", "proofreading"], "Cut a 400-word text to 200 without losing its point."],
  ["SEO", ["seo", "search engine optimisation", "search engine optimization", "keyword research"], "Find ten questions people ask about one product and plan a page that answers them."],
  ["Social media", ["social media", "instagram", "tiktok", "content creation", "community management"], "Plan one week of posts for a small shop, with the aim of each."],
  ["Analytics", ["analytics", "google analytics", "metrics", "kpi", "kpis"], "Write down what one page's numbers do and do not tell you."],
  ["Paid advertising", ["google ads", "facebook ads", "meta ads", "paid media", "ppc"], "Write a plan for a small test advert, with a limit and a moment to stop. Do not run it."],
  ["Email marketing", ["email marketing", "mailchimp", "newsletter"], "Write a three-part welcome series for a new customer."],
  ["Video editing", ["video editing", "premiere", "capcut", "final cut"], "Cut a 30-second video that makes sense without sound."],
  ["Customer service", ["customer service", "customer support", "customer care", "customer success"], "Write calm answers to three angry messages."],
  ["Written communication", ["written communication", "communication skills", "business writing"], "Explain a delay to a customer in four sentences."],
  ["Help desk tools", ["zendesk", "freshdesk", "intercom", "help desk", "ticketing"], "Draw how a complaint travels from the first message to the solution."],
  ["Sales conversations", ["sales", "selling", "negotiation", "cold calling", "lead generation"], "Write five open questions you would ask before naming a price."],
  ["CRM", ["crm", "salesforce", "hubspot"], "Keep ten made-up customers in a sheet, each with a next step and a date."],
  ["Scheduling", ["scheduling", "calendar management", "diary"], "Plan a week for a busy manager, with room for what goes wrong."],
  ["Research", ["research", "market research"], "Compare three suppliers in one table and name your sources."],
  ["Project management", ["project management", "project manager", "agile", "scrum", "trello", "asana"], "Plan a small event: tasks, who, when and what could go wrong."],
  ["Bookkeeping", ["bookkeeping", "accounting", "quickbooks", "reconciliation"], "Record a month of made-up income and costs and check that it adds up."],
  ["Financial analysis", ["financial analysis", "financial modelling", "financial modeling", "budgeting", "forecasting"], "Make a one-page budget for a small shop and name its three weakest guesses."],
  ["Teaching", ["teaching", "tutoring", "training", "lesson planning"], "Teach one small thing in ten minutes and ask what was unclear."],
  ["Networking", ["networking", "tcp/ip", "routers", "cisco"], "Draw your home network and explain each part in one line."],
  ["Computer support", ["it support", "technical support", "troubleshooting", "windows", "hardware"], "Write a guide for one computer problem that your neighbour could follow."],
  ["Cloud", ["cloud", "aws", "azure", "docker", "kubernetes"], "Put a small page online on a free plan and write down the steps."],
  ["Stock control", ["inventory", "stock control", "warehouse", "logistics", "supply chain"], "Count twenty things at home and make a list that warns when one runs low."],
  ["Recruiting", ["recruiting", "recruitment", "talent acquisition", "human resources", "hr"], "Write a fair vacancy for a job you know and five questions to ask."],
];
export const SKILLS = S.map(([name]) => name);
const byName = new Map(S.map((s) => [s[0].toLowerCase(), s]));
export const exercise = (skill: string) => byName.get(skill.toLowerCase())?.[2] ?? `Make one small thing with ${skill} that takes an hour, and write down what you did.`;
const safe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Skills that a text names, as whole words. `also` are the person's own words. */
export function skillsIn(text: string, also: string[] = []): string[] {
  const t = ` ${text.toLowerCase().replace(/\s+/g, " ")} `, has = (w: string) => new RegExp(`(?<![\\p{L}\\d])${safe(w.toLowerCase())}(?![\\p{L}\\d])`, "u").test(t);
  return [...S.filter(([n, words]) => has(n) || words.some(has)).map(([n]) => n), ...also.filter((a) => !byName.has(a.toLowerCase()) && a.trim().length > 1 && has(a))];
}

export type RoleInfo = { key: string; title: string; about: string; likes: Like[]; skills: string[]; phone: boolean; first: string };
export const ROLES: RoleInfo[] = [
  { key: "web", title: "Junior web developer", about: "You build and repair pages and small tools that people use in a browser.", likes: ["build", "look"], skills: ["HTML and CSS", "JavaScript", "React", "Git", "APIs", "Testing"], phone: false, first: "Make a one-page website for someone you know." },
  { key: "data", title: "Junior data analyst", about: "You turn lists and numbers into answers a team can use.", likes: ["numbers", "order"], skills: ["Excel or Sheets", "SQL", "Data cleaning", "Dashboards", "Statistics"], phone: false, first: "Answer one question with a public data file and a chart." },
  { key: "qa", title: "Software tester", about: "You try to break things before customers do, and explain clearly what went wrong.", likes: ["order", "build"], skills: ["Testing", "Bug reports", "Written communication", "SQL", "Git"], phone: true, first: "Test one app you use every day and write three bug reports." },
  { key: "ux", title: "Junior product designer", about: "You work out how an app should look and behave, and check it with people.", likes: ["look", "people"], skills: ["Figma", "User research", "Typography", "Written communication"], phone: false, first: "Improve one screen that annoys you and explain why." },
  { key: "graphic", title: "Graphic designer", about: "You make flyers, logos and pictures that people understand at once.", likes: ["look"], skills: ["Graphic design", "Typography", "Figma", "Social media"], phone: true, first: "Make one flyer for a real shop and ask what people read first." },
  { key: "social", title: "Social media assistant", about: "You plan and write posts, answer people and look at what worked.", likes: ["write", "look", "people"], skills: ["Social media", "Copywriting", "Graphic design", "Video editing", "Analytics"], phone: true, first: "Plan one week of posts for a small business." },
  { key: "writer", title: "Content writer", about: "You write pages, articles and emails that help a reader do something.", likes: ["write", "teach"], skills: ["Copywriting", "Editing", "SEO", "Research"], phone: true, first: "Write one page that answers a question people really ask." },
  { key: "marketing", title: "Digital marketing assistant", about: "You help a business to be found and check which effort brings customers.", likes: ["write", "numbers", "sell"], skills: ["Social media", "SEO", "Analytics", "Email marketing", "Paid advertising"], phone: false, first: "Write a one-page plan to bring ten visitors to a small site." },
  { key: "support", title: "Customer support agent", about: "You answer customers, solve their problem and note what keeps going wrong.", likes: ["people", "write"], skills: ["Customer service", "Written communication", "Help desk tools", "CRM"], phone: true, first: "Write answers to five difficult customer messages." },
  { key: "sales", title: "Sales representative", about: "You listen to what customers need and follow up until there is a yes or a no.", likes: ["sell", "people"], skills: ["Sales conversations", "CRM", "Written communication", "Research"], phone: true, first: "Write the questions you would ask before you name a price." },
  { key: "assistant", title: "Virtual assistant", about: "You keep someone's calendar, messages and small tasks under control.", likes: ["order", "people"], skills: ["Scheduling", "Written communication", "Excel or Sheets", "Research"], phone: true, first: "Plan a full week for a made-up manager." },
  { key: "project", title: "Project assistant", about: "You keep a team's tasks, dates and decisions clear.", likes: ["order", "people"], skills: ["Project management", "Scheduling", "Written communication", "Excel or Sheets"], phone: false, first: "Plan a small event with tasks, dates and risks." },
  { key: "books", title: "Bookkeeping assistant", about: "You record money in and out and make sure that it adds up.", likes: ["numbers", "order"], skills: ["Bookkeeping", "Excel or Sheets", "Financial analysis", "Written communication"], phone: false, first: "Record one made-up month for a shop." },
  { key: "it", title: "Computer support assistant", about: "You solve computer and internet problems and explain them without jargon.", likes: ["build", "people"], skills: ["Computer support", "Networking", "Customer service", "Help desk tools"], phone: false, first: "Write a repair guide that a neighbour can follow." },
  { key: "tutor", title: "Tutor or trainer", about: "You help people to learn one thing at a time.", likes: ["teach", "people"], skills: ["Teaching", "Written communication", "Research"], phone: true, first: "Teach one topic in ten minutes and ask what was unclear." },
  { key: "stock", title: "Stock and logistics assistant", about: "You know what is there, what is on its way and what runs out.", likes: ["order", "numbers"], skills: ["Stock control", "Excel or Sheets", "Scheduling", "Written communication"], phone: true, first: "Make a stock list that warns in time." },
];
export const roleOf = (key: string | null | undefined) => ROLES.find((r) => r.key === key);

export type Fit = { role: RoleInfo; because: string[]; have: string[]; missing: string[]; but: string | null };
/** Three to compare, never one answer. Liking counts most, what someone can do already second. Everything else stays open to them. */
export function recommend(i: { likes: Like[]; skills: string[]; phoneOnly: boolean }, count = 3): Fit[] {
  const can = new Set(i.skills.map((s) => s.toLowerCase()));
  return ROLES.map((role, n) => { const likes = role.likes.filter((l) => i.likes.includes(l)), have = role.skills.filter((s) => can.has(s.toLowerCase())); return { role, have, missing: role.skills.filter((s) => !have.includes(s)), n, points: likes.length * 3 / role.likes.length + likes.length + have.length * 2 - (i.phoneOnly && !role.phone ? 4 : 0),
    because: [...(likes.length ? [`You like ${likes.map((l) => LIKES[l].toLowerCase()).join(" and ")}.`] : []), ...(have.length ? [`You can already do ${have.join(", ")}.`] : []), ...(likes.length || have.length ? [] : ["It is a common place to start. You gave nothing yet to match it with."])], but: i.phoneOnly && !role.phone ? "You need a computer for most of this work." : null }; })
    .sort((a, b) => b.points - a.points || a.n - b.n).slice(0, count).map((f) => ({ role: f.role, have: f.have, missing: f.missing, because: f.because, but: f.but }));
}
