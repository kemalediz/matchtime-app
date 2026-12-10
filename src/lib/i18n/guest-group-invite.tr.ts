/**
 * BRINGING A GUEST WHO PLAYED INTO THE CLUB'S GROUP, TURKISH (Kemal,
 * 8 Dec 2026). Every key of `guest-group-invite.en.ts` (the type proves
 * it); the house rules are unit tested in
 * `__tests__/guest-group-invite-copy.test.ts`.
 */
import type { GuestGroupInviteStrings } from "./guest-group-invite.en";

const guestOf = (from: string | null | undefined) => (from ? `${from} kulübünden misafir` : "bir misafir");

export const guestGroupInviteTr: GuestGroupInviteStrings = {
  // ── To the guest ──────────────────────────────────────────────────────
  ask_dm: (p) =>
    `⚽ ${p.day} günü *${p.club}* ile oynadığın için teşekkürler, umarım keyif almışsındır. Sonraki maçlardan haberdar olmak için WhatsApp gruplarına katılmak ister misin? Evet ya da hayır yazman yeterli, istersen buradan da yanıtlayabilirsin: ${p.link}`,
  passed_on_dm: (p) => `👍 Güzel haber: *${p.club}* seni gruplarında görmek istiyor. Numaranı organizatörlerine ilettim, seni onlar ekleyecek.`,
  inv_passed_on: "Tamam. Numaran organizatörlerine iletiliyor, seni gruba onlar ekleyecek.",
  reply_yes_waiting: (p) => `👍 Harika, *${p.club}* organizatörlerine sordum. Seni grupta görmek isterlerse buradan haber vereceğim.`,
  reply_yes_link_soon: (p) => `👍 Harika, *${p.club}* grubunun bağlantısı hazır olunca buradan göndereceğim.`,
  reply_no_invited: "👍 Sorun değil, haber verdiğin için teşekkürler.",
  reply_no: (p) => `👍 Sorun değil. *${p.club}* ile oynadığın için tekrar teşekkürler.`,
  reply_later: (p) => `👍 Sorun değil, *${p.club}* ile bir sonraki maçından sonra tekrar soracağım.`,
  reply_later_last: (p) => `👍 Sorun değil, bir daha sormayacağım. *${p.club}* ile oynadığın için teşekkürler.`,
  reply_no_firm: (p) => `👍 Anlaşıldı, bir daha sormayacağım. *${p.club}* ile oynadığın için teşekkürler.`,
  inv_not_now: "Şimdi değil",
  inv_later: "Sorun değil. Onlarla bir sonraki maçından sonra tekrar soracağız.",
  inv_later_last: "Sorun değil. Bir daha sormayacağız.",
  reply_which_guest: (p) =>
    `🙋 Sana birden fazla kulübü sordum. Lütfen kastettiğin kulüple ilgili mesajı kaydırarak yanıtla, ya da buradan yanıtla: ${p.link}`,

  // ── To the organisers ─────────────────────────────────────────────────
  wants_join_dm: (p) =>
    `🙋 ${p.name} (${guestOf(p.from)}) ${p.day} günü oynadı ve gruba katılmak istiyor. Davet göndereyim mi? Evet ya da hayır yazmanız yeterli, ya da kartındaki Davet bağlantısını gönder düğmesine dokunun: ${p.link}`,
  wants_join_hq: (p) =>
    `🙋 ${p.name} (${guestOf(p.from)}) ${p.day} günü oynadı ve gruba katılmak istiyor. Davet göndereyim mi? Burada *@Match Time EVET* yazın ya da kartındaki Davet bağlantısını gönder düğmesine dokunun: ${p.link}`,
  card_handed_over: "Numarası size gönderildi. Lütfen onu WhatsApp grubuna ekleyin.",
  card_handed_over_toast: "Tamam. Gruba ekleyebilmeniz için numarasını size gönderiyorum.",
  hq_yes_ack: (p) => `✅ Teşekkürler, ${p.name} için grup davetini hallediyorum.`,
  dm_no_ack: (p) => `👍 Tamam, ${p.name} için davet yok. Kendisine bir şey söylenmeyecek.`,
  reply_which_club: (p) =>
    `🙋 Size birden fazla misafiri sordum. Lütfen kastettiğiniz kişiyle ilgili mesajı kaydırarak yanıtlayın ya da kartına dokunun: ${p.link}`,
  hand_over_notice: (p) =>
    `✅ ${p.name} gruba katılmak istiyor ve siz de evet dediniz, ama grubun davet bağlantısını kendim alamıyorum. Lütfen onu WhatsApp grubuna siz ekleyin: ${p.name}, ${p.phone}. MatchTime'ı grubun yöneticisi yaparsanız bir dahaki sefere bağlantıyı ben gönderebilirim.`,

  // ── Help ──────────────────────────────────────────────────────────────
  help_admin:
    "Oynamış bir misafir WhatsApp grubunuza katılmak isterse MatchTime önce size sorar: yönetici grubunuzda *@Match Time EVET* yazın, size özelden sorduysa evet ya da hayır diye yanıtlayın, ya da kartındaki Davet bağlantısını gönder düğmesine dokunun. Davet bağlantısı yalnızca ikiniz de evet deyince gider. MatchTime bağlantıyı alamazsa, onu sizin eklemeniz için numarası size verilir.",
  help_player:
    "Bir kulüpte misafir olarak oynadıktan sonra MatchTime sana o kulübün WhatsApp grubuna katılmak isteyip istemediğini sorabilir. Mesajına evet, hayır ya da şimdi değil yazman yeterli. Evet dersen ve kulüp de kabul ederse davet sana gelir. Hayır dersen o kulüp için bir daha sormaz; şimdi değil dersen oradaki bir sonraki maçından sonra tekrar sorar, en fazla üç kez.",
};
