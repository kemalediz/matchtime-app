/** The pool's question about his times, formats and travel distance, in English. See `pool-details.ts`. */
import type { PoolDetailsCopy } from "./pool-details";

export const POOL_DETAILS_EN: PoolDetailsCopy = {
  question: (p) =>
    `Quick one: what time can you play, which formats (${p.formats}) and how far will you travel? e.g. "after 7pm, 5 or 7-a-side, 5 miles". No reply is fine too.`,
  ask: (p) =>
    `${p.name ? `${p.name}, one` : "One"} quick question so I only send you games that suit you: what times can you play on ${p.days}, which formats do you play (${p.formats}), and how far will you travel to play, for example 5 or 10 miles? Reply here in your own words. Rather not say? No need to reply: any time and any format stay fine, your travel distance stays as it is, and I won't ask again.\n\nChange your details any time: ${p.manageLink}`,
  saved: (p) =>
    `✅ Got it, saved: ${p.days}. Formats: ${p.formats}. Travel: ${p.travel}.\n\nTo change them, just message me here in your own words, or use your page: ${p.manageLink}`,
  reask: (p) =>
    `Sorry, I didn't quite get that. Which times can you play, which formats, and how far will you travel? For example "Tuesdays after 7, 5 or 7-a-side, up to 5 miles". You can also set them on your page: ${p.manageLink}`,
  dayAnyTime: (day) => `${day} any time`,
  dayRanges: (day, ranges) => `${day} ${ranges}`,
  range: (from, to, untilLate) => (untilLate ? `from ${from}` : `${from} to ${to}`),
  formatsSaved: (list) => `${list}-a-side`,
  anyFormat: "any format",
  formatsChoice: (list) => `${list}-a-side`,
  // ── How far he will travel (2026-12-08) ──
  travelSaved: (miles) => `up to ${miles} ${miles === 1 ? "mile" : "miles"}`,
  distanceAsk: (p) =>
    `${p.name ? `${p.name}, one` : "One"} quick question so I only send you games you can get to: how far will you travel to play, for example 5, 10 or 15 miles? Just reply here.`,
};
