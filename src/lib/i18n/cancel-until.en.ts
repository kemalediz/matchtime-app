/** No games until a declared date, in English. See `cancel-until.ts`. */
import type { CancelUntilCopy } from "./cancel-until";

const EXAMPLE = "*@Match Time cancel all games until 11 January*";
const TOLD = "I've told the players' group.";

const orList = (items: string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}` : items.join("");

export const CANCEL_UNTIL_EN: CancelUntilCopy = {
  askDate: `Until which date? Tell me the last day with no games, for example ${EXAMPLE}.`,
  badDate: (error) =>
    error === "past"
      ? `That date has already gone. Tell me the last day with no games, for example ${EXAMPLE}.`
      : error === "too-far"
        ? "I can only call games off up to a year ahead. Tell me a date within the next year."
        : `I couldn't read that date. Tell me the last day with no games, for example ${EXAMPLE}.`,
  which: (p) => `Which game: ${orList(p.options)}? Say it again with the day, for example *@Match Time cancel the Friday games until 11 January*.`,
  noGames: "There's no weekly game to call off.",
  whichClub: (p) => `Which club is that for: ${orList(p.clubs)}? Tag me in that club's admin group, or its players' group, and say it there.`,
  done: (p) => {
    const lines = [`✅ Done: no *${p.activityName}* games until ${p.until}.`];
    lines.push(p.dates.length > 0 ? `Cancelled: ${p.dates.join(", ")}.` : "There were no games made for that time, and I won't make any.");
    if (p.restored.length > 0) lines.push(`Back on: ${p.restored.join(", ")}.`);
    lines.push(p.resume ? `Games resume on ${p.resume}. ${TOLD}` : TOLD);
    return lines.join("\n");
  },
  groupPost: (p) => {
    const lines = [`❌ *No ${p.activityName} games until ${p.until}*`];
    if (p.dates.length > 0) lines.push("", "Off:", ...p.dates.map((d) => `• ${d}`));
    if (p.restored.length > 0) lines.push("", "Back on:", ...p.restored.map((d) => `• ${d}`));
    lines.push("", p.resume ? `We're back on ${p.resume}. See you then! 👋` : "See you after the break! 👋");
    return lines.join("\n");
  },
  unchanged: (p) =>
    `There are already no *${p.activityName}* games until ${p.until}, and nothing left to cancel.` + (p.resume ? ` Games resume on ${p.resume}.` : ""),
  lifted: (p) => {
    const lines = [p.resume ? `✅ Done: *${p.activityName}* is back from ${p.resume}.` : `✅ Done: the break for *${p.activityName}* is over.`];
    if (p.restored.length > 0) lines.push(`Back on: ${p.restored.join(", ")}.`);
    lines.push(TOLD);
    return lines.join("\n");
  },
  liftGroupPost: (p) => {
    const lines = [p.resume ? `✅ *Games are back*: ${p.activityName} from ${p.resume}.` : `✅ *Games are back*: the break for ${p.activityName} is over.`];
    if (p.restored.length > 0) lines.push("", "Back on:", ...p.restored.map((d) => `• ${d}`));
    return lines.join("\n");
  },
  liftUnchanged: (p) =>
    (p.resume ? `*${p.activityName}* games already resume on ${p.resume}, so nothing has changed.` : `Nothing has changed for *${p.activityName}*.`) +
    ` To make the break longer, say ${EXAMPLE}.`,
  noPause: "There's no break set, so the games are on as usual.",
  web: {
    title: "No games until",
    hint: "Every game up to and including this day is cancelled, and the players' group is told. Games resume after it.",
    save: "Cancel games",
    clear: "Back on now",
    pausedUntil: (p) => `No games until ${p.until}.`,
  },
};
