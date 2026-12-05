/** No games until a declared date, in Turkish. See `cancel-until.ts`. */
import type { CancelUntilCopy } from "./cancel-until";

const EXAMPLE = "*@Match Time 11 Ocak'a kadar tüm maçları iptal et*";
const TOLD = "Oyuncu grubuna haber verdim.";

const orList = (items: string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} ya da ${items[items.length - 1]}` : items.join("");

export const CANCEL_UNTIL_TR: CancelUntilCopy = {
  askDate: `Hangi tarihe kadar? Maç olmayacak son günü yaz, örneğin ${EXAMPLE}.`,
  badDate: (error) =>
    error === "past"
      ? `O tarih geçti bile. Maç olmayacak son günü yaz, örneğin ${EXAMPLE}.`
      : error === "too-far"
        ? "Maçları en fazla bir yıl sonrasına kadar iptal edebilirim. Önümüzdeki bir yıl içinde bir tarih yaz."
        : `O tarihi okuyamadım. Maç olmayacak son günü yaz, örneğin ${EXAMPLE}.`,
  which: (p) => `Hangi maç: ${orList(p.options)}? Günüyle birlikte tekrar yaz, örneğin *@Match Time 11 Ocak'a kadar cuma maçlarını iptal et*.`,
  noGames: "İptal edilecek haftalık bir maç yok.",
  whichClub: (p) => `Bu hangi kulüp için: ${orList(p.clubs)}? O kulübün yönetici grubunda ya da oyuncu grubunda beni etiketleyip orada yaz.`,
  done: (p) => {
    const lines = [`✅ Tamam: ${p.until} tarihine kadar *${p.activityName}* maçı yok.`];
    lines.push(p.dates.length > 0 ? `İptal edilenler: ${p.dates.join(", ")}.` : "O tarihler için oluşturulmuş maç yoktu, oluşturmayacağım da.");
    if (p.restored.length > 0) lines.push(`Yeniden yapılacaklar: ${p.restored.join(", ")}.`);
    lines.push(p.resume ? `Maçlar ${p.resume} itibarıyla yeniden başlıyor. ${TOLD}` : TOLD);
    return lines.join("\n");
  },
  groupPost: (p) => {
    const lines = [`❌ *${p.until} tarihine kadar ${p.activityName} maçı yok*`];
    if (p.dates.length > 0) lines.push("", "İptal:", ...p.dates.map((d) => `• ${d}`));
    if (p.restored.length > 0) lines.push("", "Yeniden yapılacaklar:", ...p.restored.map((d) => `• ${d}`));
    lines.push("", p.resume ? `${p.resume} itibarıyla dönüyoruz. Görüşmek üzere! 👋` : "Aradan sonra görüşürüz! 👋");
    return lines.join("\n");
  },
  unchanged: (p) =>
    `${p.until} tarihine kadar zaten *${p.activityName}* maçı yok, iptal edilecek başka maç da kalmadı.` +
    (p.resume ? ` Maçlar ${p.resume} itibarıyla yeniden başlıyor.` : ""),
  lifted: (p) => {
    const lines = [p.resume ? `✅ Tamam: *${p.activityName}* ${p.resume} itibarıyla geri dönüyor.` : `✅ Tamam: *${p.activityName}* için ara bitti.`];
    if (p.restored.length > 0) lines.push(`Yeniden yapılacaklar: ${p.restored.join(", ")}.`);
    lines.push(TOLD);
    return lines.join("\n");
  },
  liftGroupPost: (p) => {
    const lines = [p.resume ? `✅ *Maçlar geri dönüyor*: ${p.activityName}, ${p.resume} itibarıyla.` : `✅ *Maçlar geri dönüyor*: ${p.activityName} için ara bitti.`];
    if (p.restored.length > 0) lines.push("", "Yeniden yapılacaklar:", ...p.restored.map((d) => `• ${d}`));
    return lines.join("\n");
  },
  liftUnchanged: (p) =>
    (p.resume ? `*${p.activityName}* maçları zaten ${p.resume} itibarıyla başlıyor, bir şey değişmedi.` : `*${p.activityName}* için bir şey değişmedi.`) +
    ` Arayı uzatmak için şöyle yaz: ${EXAMPLE}.`,
  noPause: "Ayarlanmış bir ara yok, maçlar her zamanki gibi devam ediyor.",
  web: {
    title: "Şu tarihe kadar maç yok",
    hint: "Bu gün dahil o güne kadarki tüm maçlar iptal edilir ve oyuncu grubuna haber verilir. Maçlar bu günden sonra yeniden başlar.",
    save: "Maçları iptal et",
    clear: "Maçlar yeniden başlasın",
    pausedUntil: (p) => `${p.until} tarihine kadar maç yok.`,
  },
};
