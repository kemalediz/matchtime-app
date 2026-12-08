/** The pool's question about his times, formats and travel distance, in Turkish. See `pool-details.ts`. */
import type { PoolDetailsCopy } from "./pool-details";

export const POOL_DETAILS_TR: PoolDetailsCopy = {
  question: (p) =>
    `Sana uygun maçları göndermem için: ${p.days} günleri hangi saatlerde oynayabilirsin? Hangi formatlarda oynuyorsun: ${p.formats}? Maç için ne kadar uzağa gidersin, örneğin 5 ya da 10 mil? Buraya kendi cümlelerinle yazman yeterli, örneğin "akşam 7'den sonra, 5 ya da 7 kişilik, en fazla 5 mil". İstersen seviyeni de yaz. O zamana kadar bu günlerde her saat ve her format uygun sayılır, mesafen de olduğu gibi kalır.`,
  ask: (p) =>
    `${p.name ? `${p.name}, sana` : "Sana"} uygun maçları göndermem için kısa bir soru: ${p.days} günleri hangi saatlerde oynayabilirsin, hangi formatlarda oynuyorsun (${p.formats}) ve maç için ne kadar uzağa gidersin, örneğin 5 ya da 10 mil? Buraya kendi cümlelerinle yaz. Söylemek istemezsen cevap vermene gerek yok: her saat ve her format uygun sayılmaya devam eder, mesafen de olduğu gibi kalır, bir daha sormam.\n\nBilgilerini istediğin zaman değiştirebilirsin: ${p.manageLink}`,
  saved: (p) =>
    `✅ Tamam, kaydettim: ${p.days}. Formatlar: ${p.formats}. Mesafe: ${p.travel}.\n\nDeğiştirmek için bana buradan kendi cümlelerinle yazman yeterli, ya da sayfanı kullan: ${p.manageLink}`,
  reask: (p) =>
    `Kusura bakma, tam anlayamadım. Hangi saatlerde ve hangi formatlarda oynayabilirsin, ne kadar uzağa gidersin? Örneğin "salı akşam 7'den sonra, 5 ya da 7 kişilik, en fazla 5 mil". İstersen sayfandan da ayarlayabilirsin: ${p.manageLink}`,
  dayAnyTime: (day) => `${day} her saat`,
  dayRanges: (day, ranges) => `${day} ${ranges}`,
  range: (from, to, untilLate) => (untilLate ? `${from} ve sonrası` : `${from} ile ${to} arası`),
  formatsSaved: (list) => `${list} kişilik`,
  anyFormat: "her format",
  formatsChoice: (list) => `${list} kişilik`,
  // ── How far he will travel (2026-12-08) ──
  travelSaved: (miles) => `en fazla ${miles} mil`,
  distanceAsk: (p) =>
    `${p.name ? `${p.name}, sana` : "Sana"} sadece gidebileceğin maçları göndermem için kısa bir soru: maç için en fazla ne kadar uzağa gidersin, örneğin 5, 10 ya da 15 mil? Buradan cevap yazman yeterli.`,
};
