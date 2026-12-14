/** `pool-stranger.en.ts`, in Turkish. "Yedek" for the bench, always. */
import type { PoolStrangerStrings } from "./pool-stranger.en";

export const poolStrangerTr: PoolStrangerStrings = {
  hello: "👋 Merhaba, ben MatchTime.",
  what: "MatchTime, maç yapmak isteyenler için ücretsiz bir oyuncu listesi tutar.",
  how: "Nasıl çalışır: bize bölgeni ve oynadığın günleri söyle. Yakınında bir maçın oyuncuya ihtiyacı olunca MatchTime sana yazar.",
  join: (p) => `Listeye buradan katıl: ${p.link}`,
};
