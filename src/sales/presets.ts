/**
 * Starting points per kind of business. They hold words, details and defaults only: no prices, no statistics and no promises.
 * Everything can be changed by the owner afterwards, and a business that is not listed uses "other" with its own details.
 */
export type Option = { v: string; words: string[] };
export type Field = {
  key: string; label: string; type: "number" | "year" | "choice" | "text";
  /** Words that follow a number in a chat, such as "3 bedroom". */ words: string[]; options: Option[];
  /** Which saved number satisfies a customer who names one. */ rule: "same" | "least" | "most";
  /** A place: "in Yaba" is understood even when nothing in Yaba is saved. */ place: boolean;
  /** Asked when the customer did not say it. */ ask: string | null;
};
export type Day = { day: number; from: string; to: string };
export type Settings = {
  item: string; items: string; booking: string; bookings: boolean; matching: boolean;
  /** Orders may be read from a chat. Off where nobody buys without a visit. */ orders: boolean;
  fields: Field[]; hours: Day[]; minutes: number; atOnce: number; noticeHours: number; place: string; closedOn: string[];
};
export type Preset = { id: string; name: string; keywords: string[]; settings: Settings; pack: string | null; departments: string[]; care: string | null };

const opt = (s: string): Option => { const [v, ...w] = s.split("|"); return { v: v!, words: w }; };
const f = (key: string, label: string, type: Field["type"], x: Partial<Omit<Field, "options">> & { options?: string[] } = {}): Field => ({ key, label, type, words: x.words ?? [], options: (x.options ?? []).map(opt), rule: x.rule ?? "same", place: x.place ?? false, ask: x.ask ?? null });
const week = (from: string, to: string, days = [1, 2, 3, 4, 5, 6]): Day[] => days.map((day) => ({ day, from, to }));
const AREA = f("area", "Area", "text", { place: true, ask: "Which area do you prefer?" });
const s = (x: Partial<Settings> & Pick<Settings, "item" | "items" | "fields">): Settings => ({ booking: "Appointment", bookings: true, matching: true, orders: false, hours: week("09:00", "17:00"), minutes: 60, atOnce: 1, noticeHours: 3, place: "", closedOn: [], ...x });
const FULL = ["sales", "service", "marketing", "operations", "finance"];
const p = (id: string, name: string, keywords: string, settings: Settings, pack: string | null, care: string | null = null, departments = FULL): Preset => ({ id, name, keywords: keywords.split(","), settings, pack, departments, care });

export const PRESETS: Preset[] = [
  p("real_estate", "Real estate", "real estate,property,properties,houses,apartments,flats,estate agent,estate agency,realtor,land,shortlet,rentals,letting",
    s({ item: "Property", items: "Properties", booking: "Viewing", fields: [
      f("deal", "Rent or sale", "choice", { options: ["For rent|rent|lease|let|renting", "For sale|buy|purchase|sale|buying"], ask: "Do you want to rent or to buy?" }),
      f("type", "Type", "choice", { options: ["Flat|flats|apartment|apartments", "Duplex|duplexes|terrace", "Bungalow|bungalows", "Self-contained|self contain|selfcon|studio", "Land|plot|plots", "Office|offices", "Shop|shops"] }),
      f("bedrooms", "Bedrooms", "number", { words: ["bedroom", "bed", "br", "bdr"], ask: "How many bedrooms do you need?" }), AREA, f("size", "Size", "text"), f("title", "Title document", "text")] }),
    "real-estate", "Check that the owner may sell or let each property. Never write that a property is verified unless you checked it yourself. Prices, agreements and legal questions stay with a person."),
  p("cars", "Cars and vehicles", "car,cars,vehicle,vehicles,dealership,auto dealer,tokunbo,motorcycles,motorcycle",
    s({ item: "Car", items: "Cars", booking: "Test drive", fields: [
      f("make", "Make and model", "text", { ask: "Which make or model do you like?" }), f("body", "Body", "choice", { options: ["Saloon|sedan|salon", "SUV|suvs|jeep", "Pickup|pick up|truck", "Van|bus|minibus", "Hatchback"] }), f("year", "Year", "year"),
      f("gear", "Gearbox", "choice", { options: ["Automatic|auto", "Manual|stick"] }), f("condition", "Condition", "choice", { options: ["Brand new|new", "Foreign used|tokunbo|tokumbo", "Local used|nigerian used|registered"] }), f("mileage", "Mileage", "number", { words: ["km", "kilometre", "kilometer", "mile"], rule: "most" })] }),
    null, "Say openly what is known about accidents, papers and customs duty. Prices and trade-ins stay with a person."),
  p("health", "Clinic or health service", "clinic,hospital,dentist,dental,doctor,physiotherapy,optician,medical,health,pharmacy,laboratory",
    s({ item: "Service", items: "Services", matching: false, minutes: 30, fields: [f("length", "Length", "text")] }), null,
    "Health questions always go to a person. Torch only arranges times. Have your chat texts and the way you keep patient information checked by someone qualified before you use this with real patients.", ["service", "operations", "finance"]),
  p("beauty", "Beauty and hair", "salon,hair,barber,barbing,spa,nails,makeup,beauty,massage,lashes",
    s({ item: "Service", items: "Services", minutes: 60, fields: [f("for", "For", "choice", { options: ["Women|woman|ladies|lady", "Men|man|guys", "Children|child|kids"] }), f("length", "Length", "text")] }), "services"),
  p("fitness", "Gym and coaching", "gym,fitness,yoga,personal trainer,coaching,coach,dance studio", s({ item: "Programme", items: "Programmes", booking: "Trial session", fields: [f("level", "Level", "choice", { options: ["Beginner|beginners|new", "Advanced"] }), f("where", "Where", "choice", { options: ["Online", "In person|physical"] })] }), "services"),
  p("education", "School and training", "school,course,courses,training,academy,tutor,tutors,tutorial,college,lessons,bootcamp,masterclass",
    s({ item: "Course", items: "Courses", booking: "Visit", fields: [f("subject", "Subject", "text", { ask: "What would you like to learn?" }), f("where", "Where", "choice", { options: ["Online|virtual", "In person|physical|classroom"], ask: "Do you want to learn online or in person?" }), f("weeks", "Weeks", "number", { words: ["week"], rule: "most" }), f("starts", "Next start", "text")] }),
    "education", "Never promise a grade, a job or admission. Ask for a parent or guardian when the learner is under 18."),
  p("fashion", "Fashion", "fashion,clothes,clothing,tailor,tailoring,dresses,shoes,boutique,ankara,bags,jewellery,jewelry",
    s({ item: "Item", items: "Items", booking: "Fitting", orders: true, fields: [f("colour", "Colour", "text"), f("size", "Size", "text", { ask: "Which size do you need?" }), f("material", "Material", "text")] }), "fashion"),
  p("food", "Restaurant and food", "restaurant,food,catering,caterer,cakes,bakery,cafe,bar,kitchen,meals",
    s({ item: "Dish", items: "Menu", booking: "Table", orders: true, minutes: 90, atOnce: 5, hours: week("11:00", "21:00", [1, 2, 3, 4, 5, 6, 7]), noticeHours: 2, fields: [f("type", "Type", "text"), f("serves", "Serves", "number", { words: ["people", "person", "guest"], rule: "least" })] }),
    "restaurant", "Questions about allergies always go to a person."),
  p("hospitality", "Hotel and short stays", "hotel,guest house,guesthouse,lodge,resort,airbnb,hostel,short stay",
    s({ item: "Room", items: "Rooms", booking: "Visit", fields: [f("sleeps", "Sleeps", "number", { words: ["guest", "people", "person", "adult"], rule: "least", ask: "How many people will stay?" }), f("bed", "Bed", "text"), AREA] }),
    "hospitality", "Torch does not know which nights are free. A person confirms every stay."),
  p("events", "Events and rentals", "event,events,wedding,photographer,photography,dj,decorator,hall,venue,equipment rental,video coverage",
    s({ item: "Package", items: "Packages", booking: "Meeting", fields: [f("guests", "Guests", "number", { words: ["guest", "people", "person"], rule: "least", ask: "How many guests do you expect?" }), f("includes", "Includes", "text"), AREA] }), "services", "A person checks that your event date is free."),
  p("repairs", "Repairs and home services", "repair,repairs,mechanic,plumber,plumbing,electrician,cleaning,cleaner,technician,installation,solar,generator,laundry,painter",
    s({ item: "Service", items: "Services", booking: "Visit", minutes: 60, fields: [f("for", "For", "text", { ask: "What needs to be done?" }), { ...AREA, ask: "Where are you?" }] }), "services"),
  p("manufacturing", "Manufacturing and supplies", "manufacturer,manufacturing,factory,building materials,cement,supplier,supplies,wholesale,distributor,industrial,spare parts,machinery,packaging,farm,agriculture",
    s({ item: "Product", items: "Products", booking: "Meeting", orders: true, fields: [f("grade", "Grade or type", "text", { ask: "Which type or grade do you need?" }), f("size", "Size", "text"), f("least", "Smallest order", "number", { words: ["bag", "ton", "carton", "piece", "unit"], rule: "most" })] }), "ecommerce", "Bulk prices and credit stay with a person."),
  p("logistics", "Delivery and transport", "logistics,delivery company,dispatch,haulage,courier,transport,shipping,freight,movers",
    s({ item: "Service", items: "Services", booking: "Pickup", minutes: 60, atOnce: 3, fields: [f("from", "From", "text"), f("to", "To", "text", { ask: "Where should it go?" }), f("vehicle", "Vehicle", "text")] }), "services", "Goods that are banned or dangerous always go to a person."),
  p("finance", "Finance and insurance", "insurance,loan,loans,microfinance,investment,finance,bank,pension",
    s({ item: "Service", items: "Services", matching: false, minutes: 45, hours: week("09:00", "16:00", [1, 2, 3, 4, 5]), fields: [] }), null,
    "Torch only arranges appointments here. It gives no advice and compares no products. Have your texts and permits checked by someone qualified first.", ["service", "finance"]),
  p("services", "Professional services", "consulting,consultant,lawyer,law firm,accountant,accounting,agency,design,designer,software,it services,architect,marketing agency,recruitment",
    s({ item: "Service", items: "Services", booking: "Consultation", minutes: 45, hours: week("09:00", "17:00", [1, 2, 3, 4, 5]), fields: [f("for", "For", "text", { ask: "What do you need help with?" }), f("length", "Length", "text")] }), "consulting", "Torch gives no legal, tax or other professional advice to your clients."),
  p("retail", "Shop and online store", "shop,store,retail,supermarket,electronics,phones,gadgets,furniture,cosmetics,perfume,books,online store,sell online",
    s({ item: "Product", items: "Products", orders: true, bookings: false, booking: "Visit", fields: [f("brand", "Brand", "text"), f("colour", "Colour", "text"), f("size", "Size", "text")] }), "retail"),
  p("other", "Another kind of business", "", s({ item: "Item", items: "Items", fields: [f("type", "Type", "text", { ask: "What are you looking for?" })] }), null),
];
export const preset = (id: string) => PRESETS.find((x) => x.id === id);

/** Reads "I run a car dealership in Abuja". The longest known words win; nothing is guessed when no word is known. */
export function readBusiness(text: string): Preset {
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, score = (x: Preset) => x.keywords.reduce((n, k) => (k && t.includes(` ${k} `) ? n + k.length : n), 0);
  const best = PRESETS.map((x) => ({ x, n: score(x) })).sort((a, b) => b.n - a.n)[0]!;
  return best.n > 0 ? best.x : preset("other")!;
}
