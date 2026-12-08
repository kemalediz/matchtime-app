/** `pool-near-miss.en.ts`, in Turkish. */
import type { PoolNearMissStrings } from "./pool-near-miss.en";

export const poolNearMissTr: PoolNearMissStrings = {
  offer_further: (p) => `📏 Bu maç ${p.miles} mil uzaklıkta, senin ${p.limit} millik sınırından daha uzak. Yine de ister misin?`,
  panel_asked_further: (p) =>
    `${p.nearby > 0 ? `Yakındaki ${p.nearby} oyuncuya ve biraz daha uzaktaki ${p.further} oyuncuya` : `Biraz daha uzaktaki ${p.further} oyuncuya`} soruldu${
      p.declined > 0 ? `, ${p.declined} kişi hayır dedi` : ""
    }.`,
  help_player: (p) =>
    `Ara sıra, gidebileceğin mesafeden biraz daha uzaktaki bir maç (en fazla ${p.max} mil) soru olarak teklif edilir: mesajda ne kadar uzak olduğu yazar, kararı sen verirsin.`,
  help_admin: (p) =>
    `Kendi mesafelerindeki oyuncular yerleri dolduramazsa MatchTime biraz daha uzaktaki oyunculara da (en fazla ${p.max} mil) soru olarak sorar.`,
};
