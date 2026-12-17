/**
 * Per-language TEXT helpers that are grammar rather than copy: things
 * a string table cannot hold because they take a list.
 *
 * Pure. No clock, no database.
 */
import { normaliseLang, type Lang } from "./lang";

/**
 * "A, B and C" / "A, B ve C". The English form is `compose.ts`'s
 * `joinList` byte for byte (no Oxford comma); the "+" and "&" house
 * styles elsewhere (`format-switch.ts`, `mom-announcement.ts`) are
 * language-free and are not this function's business.
 */
export function joinList(lang: Lang | string | null | undefined, names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  const and = normaliseLang(lang) === "tr" ? "ve" : "and";
  return `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`;
}

/** "A, B or C" / "A, B ya da C": the choice form of `joinList`, for a
 *  question that offers the reader candidates. */
export function joinChoice(lang: Lang | string | null | undefined, names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  const or = normaliseLang(lang) === "tr" ? "ya da" : "or";
  return `${names.slice(0, -1).join(", ")} ${or} ${names[names.length - 1]}`;
}

/** One decimal place, with the language's own decimal mark ("7.8" /
 *  "7,8"). The stats answers print every rating through this. */
export function oneDecimal(lang: Lang | string | null | undefined, x: number): string {
  const s = x.toFixed(1);
  return normaliseLang(lang) === "tr" ? s.replace(".", ",") : s;
}

/** The first word of a name ("Bob" of "Bob Out"), for an example the
 *  reader types back ("say *Bob IN*"). The whole name when it is one word. */
export function firstWord(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/**
 * The start of a badges-post line: "🏆 *Man of the Match*", or with the
 * match the badge came from, "🏆 *Man of the Match* (Tue 8 Dec)" (the
 * date already written in the club's language, `dayLabel`). Badge names
 * stay English in every language, as on the stats page.
 */
export function badgeLineHead(p: { emoji: string; label: string; date?: string }): string {
  return p.date ? `${p.emoji} *${p.label}* (${p.date})` : `${p.emoji} *${p.label}*`;
}
