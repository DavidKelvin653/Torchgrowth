/** Private data that can be recognised by its form alone. */
/** Characters that a person cannot see but a model reads. */
export const HIDDEN = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u{E0000}-\u{E007F}]/gu;
export const KEY = /\b(?:(?:sk|pk|rk|whsec|xox[abprs]|gh[pousr]|glpat|EAA|AIza|ya29)[-_.A-Za-z0-9]{10,}|(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,})/g;
export const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi;
export const PHONE = /\+?\d(?:[\s().-]?\d){8,14}/g;
/** The same text without keys, email addresses and phone numbers. */
export const masked = (s: string) => s.replace(HIDDEN, "").replace(KEY, "[removed]").replace(EMAIL, "[email]").replace(PHONE, "[phone number]");
