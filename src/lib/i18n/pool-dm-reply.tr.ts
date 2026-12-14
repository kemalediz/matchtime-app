/** `pool-dm-reply.en.ts`, in Turkish. "Yedek" for the bench, always. */
import type { PoolDmReplyStrings } from "./pool-dm-reply.en";

export const poolDmReplyTr: PoolDmReplyStrings = {
  further_game: (p) => `⚽ Oyuncu arayan en yakın maç: *${p.club}*, ${p.game}, *${p.day}*, ${p.venue}. ${p.places} oyuncu arıyorlar.`,
  book_cta: (p) => `*EVET* yaz, seni yazayım, ya da dokun: ${p.link}`,

  games_head: (p) => (p.n === 1 ? "Yakınında oyuncu arayan bir sonraki maç:" : `Yakınında oyuncu arayan sonraki ${p.n} maç:`),
  game_line: (p) => `⚽ *${p.club}*, ${p.game}, *${p.day}*`,
  places_open: (p) => `🙋 ${p.places} boş yer`,
  take_one: (p) => `Yeri almak için *EVET* yaz, ya da dokun: ${p.link}`,
  tap: (p) => `Dokun: ${p.link}`,
  take_many: "Yeri almak için numarasını yaz, ya da bağlantısına dokun.",

  nothing: "Şu an yakınında oyuncu arayan bir maç yok.",
  settings: (p) => `Ayarların: ${p.area ? `*${p.area}* çevresi, ` : ""}${p.travel}, ${p.days}, ${p.formats}.`,
  will_message: "Yakınında bir kulüp oyuncu aradığında hemen yazarım.",
  travel_further: (p) => `Daha uzağa gidebilir misin? Buradan değiştir: ${p.link}`,

  cant_help: (p) =>
    `Kusura bakma, bu konuda buradan yardımcı olamıyorum.\nYaptığım iş: yakınında oyuncu arayan maçları bulmak ve bir yer açılınca sana yazmak.\nİstediğin zaman "bir sonraki maç ne zaman?" diye sorabilirsin.\nBilgilerin: ${p.link}`,

  asked_club: "Organizatöre bu yeri alıp alamayacağını sordum. Sana haber vereceğim.",
  club_yes: "✅ Güzel haber: organizatör evet dedi.",
  club_no: (p) => `Kusura bakma, ${p.club} kulübünün ${p.day} maçındaki yer bu sefer olmadı. Yakınında başka bir maç oyuncu aradığında sana yazarım.`,
  organiser_ask: (p) =>
    `🙋 MatchTime oyuncu listesinden ${p.name}, ${p.day} maçınızda oynamak istiyor. Bölgesi sahaya yaklaşık ${p.miles} uzaklıkta, ${p.formats} oynuyor. Bu maç için oyuncu listesine sormadınız, bu yüzden önce size soruyorum: ${p.name} için boş yerlerinizden birini teklif edeyim mi? Cevaplamak için dokunun: ${p.link}`,
  page_title: "MatchTime oyuncu listesinden bir oyuncu",
  page_body: (p) =>
    `${p.name}, ${p.club} kulübünün ${p.day} maçında oynamak istiyor. Bölgesi sahaya yaklaşık ${p.miles} uzaklıkta, ${p.formats} oynuyor. Evet derseniz MatchTime boş yerlerinizden birini ona teklif eder, yeri alınca size haber verilir.`,
  page_yes: "Evet, yeri teklif et",
  page_no: "Hayır, bu sefer değil",
  page_done_yes: "Tamam. MatchTime yeri ona teklif etti.",
  page_done_no: "Tamam. MatchTime ona nazikçe haber verecek.",
  page_closed: "Bu isteğe zaten cevap verilmiş ya da maç artık açık değil.",
  page_already: "Tamam. Bu maç için zaten bir yeri ya da teklifi var, başka bir şey gerekmiyor.",
};
