// The explainer card's topic category: which vector icon, accent colour and header label a concept card draws. The
// brain is only for psychology; money, data, health, law / work and tech-scam concepts get their own icon. Pure: the
// app (Show Bible sanitizer, beat table) and the renderer share it.

export const CARD_CATEGORIES = ["psychology", "finance", "data", "health", "law_work", "tech_scam"] as const;
export type CardCategory = (typeof CARD_CATEGORIES)[number];

/** The card's header label per category. */
export const CATEGORY_LABEL: Record<CardCategory, string> = {
  psychology: "PSIKOLOGI",
  finance: "KEUANGAN",
  data: "DATA",
  health: "KESEHATAN",
  law_work: "HUKUM & KERJA",
  tech_scam: "AWAS PENIPUAN",
};

/** The icon's accent fill per category (the outline stays ink). */
export const CATEGORY_ACCENT: Record<CardCategory, string> = {
  psychology: "#F9A8D4",
  finance: "#FFC93C",
  data: "#7DD3FC",
  health: "#86EFAC",
  law_work: "#C4B5FD",
  tech_scam: "#FF8A3D",
};

const CATEGORY_RX: Record<CardCategory, RegExp> = {
  psychology: /\b(otak|brain|psikolog\w*|psycholog\w*|dopamin\w*|serotonin|endorfin|mental|bias|sugesti|placebo|persepsi|nostalgi\w*|kebiasaan|habit|emosi\w*|ilusi|kognitif|cognitive|fomo|gengsi|insecure|overthinking|validasi|fallacy|efek)\b/gi,
  finance: /\b(uang|duit|gaji|cicilan|utang|hutang|pinjol|paylater|kredit|investasi|saham|kripto|crypto|tabungan|nabung|menabung|bunga|inflasi|harga|diskon|belanja|boros|hemat|dompet|saldo|rupiah|rp|keuangan|finansial|financial|budget|anggaran|cuan|modal|pajak|asuransi|dana darurat|kaya|miskin|thr|bonus)\b/gi,
  data: /\b(data|persen|persentase|survei|survey|riset|statistik\w*|grafik|tren|trend|angka|rata-rata|median|sampel|studi|penelitian|laporan|bps)\b/gi,
  health: /\b(dokter|obat|antibiotik|vitamin|gula|jantung|tidur|kesehatan|sehat|sakit|penyakit|virus|bakteri|imun\w*|diabetes|kolesterol|darah|tensi|kalori|diet|olahraga|gizi|nutrisi|kafein|kopi|rokok|vape|ginjal|lambung|insomnia|sirkadian|hormon|kortisol)\b/gi,
  law_work: /\b(hukum|pasal|undang-undang|uu|tilang|polisi|pidana|perdata|denda|kontrak|perjanjian|kerja|kantor|karyawan|bos|atasan|lembur|phk|pesangon|resign|cuti|hrd|gaji pokok|ump|umr|buruh|magang|freelance|kontrak kerja|somasi|pengadilan|sidang|legal)\b/gi,
  tech_scam: /\b(penipuan|penipu|scam|scammer|hoaks|hoax|phishing|otp|akun|password|kata sandi|hacker|hack\w*|diretas|retas|deepfake|apk|tautan|malware|virus komputer|judi online|judol|investasi bodong|bodong|ponzi|skema|catfish\w*|pishing|social engineering|rekayasa sosial|kurir paket|undangan pernikahan)\b/gi,
};

/** Ties go to the more specific category; psychology only wins on its own words. */
const TIE_ORDER: CardCategory[] = ["tech_scam", "law_work", "health", "finance", "data", "psychology"];

/** The category a text is about (keyword score), or null when it names none. */
export function inferCardCategory(text: string | null | undefined): CardCategory | null {
  const t = String(text ?? "");
  if (!t.trim()) return null;
  let best: CardCategory | null = null;
  let bestScore = 0;
  for (const c of TIE_ORDER) {
    const score = (t.match(CATEGORY_RX[c]) ?? []).length;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/** A known category name (from the script's cardCategory), else null. */
export const asCardCategory = (v: unknown): CardCategory | null => (typeof v === "string" && (CARD_CATEGORIES as readonly string[]).includes(v) ? (v as CardCategory) : null);
