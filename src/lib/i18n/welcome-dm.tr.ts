/**
 * THE NEW PLAYER WELCOME DM'S WORDS, TURKISH (10 Dec 2026). Same keys as
 * `welcome-dm.en.ts`; see that file for the rules. A DM to one person, so
 * "sen", as the friend link's DMs. Names and times sit where Turkish needs
 * no suffix ("Salı 7'li maçını (saat 21:30)").
 */
import type { WelcomeDmStrings } from "./welcome-dm.en";

export const welcomeDmTr: WelcomeDmStrings = {
  opener: (p) =>
    `👋 *${p.club}* grubuna hoş geldin${p.player ? `, ${p.player}` : ""}! Ben MatchTime, ${p.game ? `${p.game.name} maçını (saat ${p.game.time})` : "bu grubun maçlarını"} düzenlemeye yardım ediyorum. Nasıl işlediğini anlatayım:`,

  playing_weekly: `✅ *Oynamak:* grupta *VARIM* ya da *YOKUM* yaz, beni etiketlemene gerek yok.`,
  playing_rolling: (p) =>
    `✅ *Oynamak:* bu grupta her hafta aynı kadro oynar: geçen maçta oynadıysan kadrodasın, gelemeyeceksen *YOKUM* yazman yeter. Henüz kadroda değil misin? ${p.organisersPick ? "*VARIM* yaz, seni yedeğe yazarım." : "*VARIM* yaz."} Beni etiketlemene gerek yok.`,
  playing_from_list: `✅ *Oynamak:* kadro listesini organizatörler belirler. Gelemeyecek misin? Grupta *YOKUM* yaz, beni etiketlemene gerek yok.`,
  playing_monthly: (p) =>
    `✅ *Oynamak:* bu grupta aylık kadro var. Daimi oyuncular ayın her maçında kadrodadır, gelemeyecekleri maç için *YOKUM* yazarlar. Daimi oyuncu değil misin? Yer açılınca ${p.organisersPick ? "*VARIM* yaz; yedeğe girersin, kimin oynayacağını organizatörler seçer." : "*VARIM* yazıp yeri al."} Beni etiketlemene gerek yok.`,
  reacts: (p) => `Kadrodaysan ✅, ${p.bench ? "yedekteysen 🪑, " : ""}çıktıysan 👋 ile tepki veririm.`,
  maybe: `Emin değil misin? *Belki* yaz, maçtan yaklaşık 24 saat önce sana sorarım.`,

  bench: `🪑 *Yedek:* kadro dolunca geç gelen *VARIM* yedeğe yazılır, biri çıkarsa yedekteki ilk kişi kadroya geçer.`,
  bench_organiser: `🪑 *Yedek:* *VARIM* yazınca yedeğe yazılırsın, boşalan her yere kimin gireceğini organizatörler seçer.`,

  list_head: `📋 *Liste:*`,
  lead: (clause) => clause.charAt(0).toLocaleLowerCase("tr") + clause.slice(1),
  list_daily: (p) => `kadro dolup yedekte ${p.thin} kişi olana kadar her gün saat 17:00'de gruba gönderirim.`,
  list_deadline: (p) => `Oynayamayacaksan *${p.day} ${p.time}* saatine kadar *YOKUM* yaz.`,
  list_final: (p) => `Son listeyi ${p.day} ${p.time} saatinde buraya gönderirim.`,
  organisers_share: (p) =>
    p.list && p.teams
      ? `📋 *Liste ve takımlar:* kadro listesini ve takımları sana organizatörler paylaşır.`
      : p.list
        ? `📋 *Liste:* kadro listesini sana organizatörler paylaşır.`
        : `⚖️ *Takımlar:* takımları sana organizatörler paylaşır.`,

  teams: `⚖️ *Takımlar:* maç günü beni etiketleyip iste (örneğin *@Match Time takımları kur*), iki dengeli takım kurayım.`,
  ratings_and_mom: `⭐ *Puanlar ve maçın oyuncusu:* her maçın ertesi sabahı sana özelden bir bağlantı gönderirim; diğerlerini puanlar, en iyi oynayanı seçersin.`,
  ratings: `⭐ *Puanlar:* her maçın ertesi sabahı sana diğerlerini puanlaman için özelden bir bağlantı gönderirim.`,
  mom_organisers: `🏆 *Maçın oyuncusu:* her maçtan sonra en iyi oynayanı organizatörler seçer.`,
  fees: (p) =>
    `💷 *Maç ücretleri:* her maçtan sonra sana ${p.mode === "card" ? "kartla" : p.mode === "bank" ? "banka ile" : "kart ya da banka ile"} ödemen için bir bağlantı gönderirim.`,
  friend: `👥 *Arkadaş getirmek:* grupta söyle, ona göndermen için sana özelden bir bağlantı yollarım.`,
  remind: `⏰ *Hatırlatma:* beni etiketleyip ne zaman istediğini yaz (örneğin *@Match Time perşembe hatırlat*), o zaman sana özelden yazarım.`,

  help: `❓ Başka bir şey için: grupta *@Match Time yardım* diye etiketle ya da buradan bana *yardım* yaz.`,
  help_tag_only: `❓ Başka bir şey için: grupta beni etiketle (örneğin *@Match Time yardım*) ya da buradan bana *yardım* yaz.`,
};
