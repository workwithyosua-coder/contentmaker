// The topic engine: an 8-pillar editorial rotation for the scheduler's auto-generated topics, so Uco & Ocu argue about
// things that matter to an Indonesian viewer's wallet, health, career or future (not the same micro-lifestyle tropes).
// Pure: the pillars, the rotation (never the same pillar twice in a row, the least recently used first, routed to the
// slot's format), the cliché banlist, subject de-duplication, the Gemini prompt, and a curated fallback bank. The
// database side (recent topics, writing seeds) is in scheduler-server.ts and scripts/rework-schedule.mts.
import type { EpisodeFormat } from "./scheduler";

export type PillarId = "career" | "economy" | "tech" | "health" | "environment" | "society" | "consumer" | "civic";
export type Pillar = { id: PillarId; label: string; brief: string; formats: EpisodeFormat[] };

/** The 8 pillars, each with the formats it suits (Comedy Debate: relatable behaviour; Koran Kinetik: systems, data). */
export const PILLARS: Pillar[] = [
  {
    id: "career",
    label: "Karier, kerja & pendidikan",
    brief: "batas usia di lowongan (maks 25 tahun, pengalaman 5 tahun), inflasi gelar, magang tidak dibayar, burnout vs daya tawar, AI menggeser pekerjaan level awal",
    formats: ["koran_kinetik", "comedy_debate", "diagram_taktis"],
  },
  {
    id: "economy",
    label: "Ekonomi kelas menengah & makro",
    brief: "hitungan generasi sandwich, jarak UMR vs harga rumah Jabodetabek, inflasi tersembunyi, langganan tanpa pernah memiliki, titik buta dana pensiun",
    formats: ["koran_kinetik", "comedy_debate", "diagram_taktis"],
  },
  {
    id: "tech",
    label: "Teknologi, AI & bertahan di dunia digital",
    brief: "penipuan suara / video deepfake ke keluarga, psikologi phishing file APK, jebakan algoritma kemarahan, pelacakan perilaku & kebocoran data, pencurian perhatian",
    formats: ["comedy_debate", "koran_kinetik", "diagram_taktis"],
  },
  {
    id: "health",
    label: "Kesehatan & mitos medis berbasis bukti",
    brief: "antibiotik tanpa resep untuk flu (resistensi antimikroba), mikroplastik & wadah plastik dipanaskan, gula tersembunyi di minuman 'sehat', utang tidur, jebakan metabolisme duduk seharian",
    formats: ["comedy_debate", "koran_kinetik"],
  },
  {
    id: "environment",
    label: "Lingkungan, satwa & sistem kota",
    brief: "biaya kesehatan PM2.5 Jabodetabek, penurunan tanah Jakarta / Pantura, krisis sampah & TPST, keanekaragaman hayati Indonesia yang terancam, tambah lajur tol malah makin macet (induced demand / paradoks Braess)",
    formats: ["koran_kinetik", "diagram_taktis"],
  },
  {
    id: "society",
    label: "Masyarakat, psikologi & relasi modern",
    brief: "kesepian di kota meski selalu terhubung, 'anak sebagai investasi orang tua', efek penonton (bystander) saat darurat, psikologi hoaks grup WA keluarga, kecemasan status",
    formats: ["comedy_debate"],
  },
  {
    id: "consumer",
    label: "Kuasa konsumen, penipuan & trik sistemik",
    brief: "survivorship bias kekayaan palsu & kelas / kripto / judol predator, jebakan klausul asuransi & syarat ketentuan, dark pattern aplikasi, klaim makanan / kesehatan yang menyesatkan",
    formats: ["comedy_debate", "koran_kinetik"],
  },
  {
    id: "civic",
    label: "Melek warga & sistem sehari-hari",
    brief: "hak konsumen / pekerja di Indonesia yang jarang diketahui, gagal desain ruang publik, kenapa layanan publik 'viral dulu baru diperbaiki'",
    formats: ["koran_kinetik", "diagram_taktis", "comedy_debate"],
  },
];
export const PILLAR_IDS = PILLARS.map((p) => p.id);
export const pillarById = (id: string | null | undefined) => PILLARS.find((p) => p.id === id) ?? null;

/** The formats auto-generated topics may run as (never Affiliate Debate: a product drives that one). */
export const AUTO_FORMATS: readonly EpisodeFormat[] = ["comedy_debate", "koran_kinetik"];
/** An auto slot's format: Affiliate Debate only with an active product; anything else Comedy Debate / Koran Kinetik. */
export const autoFormat = (format: EpisodeFormat, activeProducts: number): EpisodeFormat => (format === "affiliate" && activeProducts < 1 ? "comedy_debate" : format);

/** Overused micro-lifestyle tropes the engine never suggests on its own (an owner can still type them as a seed). */
export const CLICHES: { label: string; rx: RegExp }[] = [
  { label: "kopi susu", rx: /kopi\s*susu/i },
  { label: "Indomie + nasi", rx: /indomie\s*(\+|pakai|plus|dan|sama|campur)?\s*nasi|nasi\s*(\+|pakai|plus|dan|sama)?\s*indomie/i },
  { label: "bubur diaduk", rx: /bubur\s*(di)?aduk|bubur\s*(nggak|gak|tidak)\s*diaduk/i },
  { label: "7 alarm", rx: /\b(7|tujuh)\s*alarm|alarm\s*(berkali|snooze)/i },
  { label: "gratis ongkir", rx: /gratis\s*ongkir/i },
  { label: "paylater", rx: /pay\s*-?\s*later/i },
  { label: "skincare mahal", rx: /skincare\s*(mahal|premium)|serum\s*mahal/i },
  { label: "10.000 langkah", rx: /(10[.,]?000|sepuluh\s*ribu)\s*langkah/i },
  { label: "parkir liar", rx: /parkir\s*liar/i },
];
export const clicheIn = (text: string) => CLICHES.find((c) => c.rx.test(text))?.label ?? null;

/** Invented or vague premises the engine must not build an episode on. */
export const INVENTED_PREMISE = /aturan viral|katanya (di )?(sosmed|medsos|tiktok|internet)|konon|kabarnya (sih)?|rumor/i;

const STOP = new Set(
  "yang dan atau untuk dengan karena tapi juga lagi sama kalau biar bikin jadi udah sudah belum banget setiap tiap terus padahal nggak gak tidak bukan itu ini ada akan bisa dari pada para kita kami mereka gue gua lo lu uco ocu sementara sedangkan sambil menjelaskan memaparkan mengingatkan membongkar menyoroti mengutip membela ngotot yakin takut khawatir cemas percaya bilang kenapa gimana apa siapa beneran cuma malah atau".split(
    " ",
  ),
);
const contentWords = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * Two topics are the same core subject: they share a content-word pair in a row ("mandi malam", "air alkali"), or a
 * third of their content words.
 */
export function sameSubject(a: string, b: string): boolean {
  const A = contentWords(a);
  const B = contentWords(b);
  if (!A.length || !B.length) return false;
  const pairs = (w: string[]) => new Set(w.slice(1).map((x, i) => `${w[i]} ${x}`));
  const pb = pairs(B);
  for (const p of pairs(A)) if (pb.has(p)) return true;
  const sa = new Set(A);
  const sb = new Set(B);
  let both = 0;
  for (const w of sa) if (sb.has(w)) both++;
  return both / (sa.size + sb.size - both) >= 0.34;
}

/** The pillar a stored topic source names ("gemini:health", "bank:tech"), or null (manual, old-style "gemini"). */
export function pillarOfSource(source: string | null | undefined): PillarId | null {
  const m = /^(?:gemini|bank):([a-z]+)$/.exec(source ?? "");
  return m && (PILLAR_IDS as string[]).includes(m[1]) ? (m[1] as PillarId) : null;
}
/** "(Gemini)" / "(topic bank)" for the queue, from a stored topic source. */
export const isAutoSource = (source: string | null | undefined) => /^(gemini|bank)(:|$)/.test(source ?? "");

/**
 * Pillars for `formats.length` new slots (same order): each suited to its slot's format, never the same pillar as the
 * slot before it (the last pillar used, then each new pick), least recently used first (`recent`, newest first), and
 * every pillar once before any repeats.
 */
export function pickPillars(formats: EpisodeFormat[], recent: (PillarId | null)[]): PillarId[] {
  const history = recent.filter(Boolean) as PillarId[];
  const lastUsed = (id: PillarId) => {
    const i = history.indexOf(id);
    return i === -1 ? Infinity : i; // lower = more recent
  };
  const out: PillarId[] = [];
  let prev: PillarId | null = history[0] ?? null;
  for (const f of formats) {
    const fmt: EpisodeFormat = f === "affiliate" ? "comedy_debate" : f;
    const ranked = [...PILLARS]
      .filter((p) => p.id !== prev)
      .sort((a, b) => {
        const suits = Number(b.formats.includes(fmt)) - Number(a.formats.includes(fmt));
        if (suits) return suits;
        // not used in this batch yet, then the least recently used, then the list order
        const inBatch = Number(out.includes(a.id)) - Number(out.includes(b.id));
        if (inBatch) return inBatch;
        return lastUsed(b.id) - lastUsed(a.id) || PILLAR_IDS.indexOf(a.id) - PILLAR_IDS.indexOf(b.id);
      });
    const pick = ranked[0].id;
    out.push(pick);
    prev = pick;
  }
  return out;
}

/**
 * The Gemini prompt for new topics: one per slot, each in its assigned pillar and format, framed as a debate-worthy
 * tension with real stakes and one verifiable anchor; never a banned cliché, an invented premise or a recent subject.
 * The creator's hint is a direction, not a list to repeat.
 */
export function topicPrompt(p: { slots: { format: EpisodeFormat; pillar: PillarId; formatLabel: string }[]; recent: string[]; hint?: string | null }): string {
  const one = (s: string) => s.replace(/[\r\n"`<>{}]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return `Kamu editor topik untuk "Uco & Ocu", serial video pendek berbahasa Indonesia (Uco: heboh, optimis, sering salah kaprah; Ocu: kalem, sinis, bawa data).
Tulis ${p.slots.length} topik episode, satu per slot di bawah (urutannya sama). Tiap topik WAJIB:
- berada di pilar dan format slotnya;
- menjelaskan kenapa ini PENTING buat dompet, kesehatan, karier, atau masa depan penonton Indonesia;
- berupa ketegangan yang layak diperdebatkan (judul pendek, mis. "X: Y atau Z?"), lalu satu kalimat "Taruhannya: ..." yang menyebut SATU konsep, studi, data resmi, atau hitungan nyata yang bisa dicek;
- maksimal 35 kata, tanpa em dash, tanpa angka atau studi karangan, tanpa premis karangan ("aturan viral kantor", "katanya di sosmed").
DILARANG topik klise gaya hidup receh: ${CLICHES.map((c) => c.label).join(", ")}.
DILARANG mengulang subjek yang sama dengan topik terbaru ini (termasuk variasinya):
${p.recent.map((r) => `- ${one(r)}`).join("\n") || "- (belum ada)"}
${p.hint ? `Arah dari kreator (boleh dipakai SEKALI kalau subjeknya belum ada di daftar di atas, jangan diulang-ulang): ${one(p.hint)}\n` : ""}Slot:
${p.slots.map((s, i) => `${i + 1}. Format ${s.formatLabel}. Pilar: ${pillarById(s.pillar)!.label} (contoh arah: ${pillarById(s.pillar)!.brief}).`).join("\n")}
Jawab JSON {"seeds": ["topik slot 1", "topik slot 2", ...]}.`;
}

/** Why a suggested topic can't be used (empty = fine). */
export function topicProblems(topic: string, recent: string[]): string[] {
  const out: string[] = [];
  const c = clicheIn(topic);
  if (c) out.push(`cliché: ${c}`);
  if (INVENTED_PREMISE.test(topic)) out.push("invented / vague premise");
  const dup = recent.find((r) => sameSubject(topic, r));
  if (dup) out.push(`same subject as "${dup.slice(0, 60)}"`);
  if (topic.trim().split(/\s+/).length < 4) out.push("too short");
  return out;
}

export type BankTopic = { pillar: PillarId; format: EpisodeFormat; topic: string };
/**
 * Curated high-stakes topics: the fallback when Gemini's suggestion fails the checks, and the source for the
 * schedule:rework helper. Each names a real tension and a verifiable anchor.
 */
export const TOPIC_BANK: BankTopic[] = [
  { pillar: "career", format: "koran_kinetik", topic: "Syarat Kerja Maksimal 25 Tahun: Cari Talent atau Cari yang Gampang Disuruh? Taruhannya: diskriminasi usia di lowongan dan aturan Kemnaker soal syarat usia." },
  { pillar: "health", format: "comedy_debate", topic: "Beli Antibiotik Tanpa Resep Buat Flu: Cepet Sembuh atau Cetak Bakteri Kebal? Taruhannya: flu itu virus, dan resistensi antimikroba (AMR) yang diperingatkan WHO." },
  { pillar: "environment", format: "koran_kinetik", topic: "Nambah Jalur Tol Malah Makin Macet: Salah Mobil atau Salah Desain Kota? Taruhannya: induced demand dan paradoks Braess, jam hidup yang habis di jalan." },
  { pillar: "tech", format: "comedy_debate", topic: "Penipuan Suara AI & File APK di Grup Keluarga: Kenapa Orang Pinter Tetap Kena? Taruhannya: kloning suara dari beberapa detik rekaman dan psikologi urgensi." },
  { pillar: "economy", format: "koran_kinetik", topic: "Generasi Sandwich Gaji UMR: Nanggung Ortu dan Anak, Kapan Nabung Buat Diri Sendiri? Taruhannya: hitungan UMR Jabodetabek lawan biaya dua generasi." },
  { pillar: "society", format: "comedy_debate", topic: "Anak Sebagai Investasi Orang Tua: Bakti atau Beban Turun-temurun? Taruhannya: siklus generasi sandwich dan ekspektasi balas budi." },
  { pillar: "consumer", format: "comedy_debate", topic: "Kelas Cara Cepat Kaya: Bukti Sukses atau Cuma Survivorship Bias? Taruhannya: kita cuma lihat yang berhasil, ribuan yang rugi diam." },
  { pillar: "civic", format: "koran_kinetik", topic: "Viral Dulu Baru Diperbaiki: Kenapa Layanan Publik Nunggu Masuk FYP? Taruhannya: kanal pengaduan resmi seperti SP4N-LAPOR! yang jarang dipakai." },
  { pillar: "career", format: "comedy_debate", topic: "Magang Nggak Dibayar Demi Pengalaman: Investasi Karier atau Tenaga Kerja Gratis? Taruhannya: hitungan biaya hidup magang berbulan-bulan tanpa uang saku." },
  { pillar: "health", format: "koran_kinetik", topic: "Minuman Kemasan Berlabel Sehat: Gulanya Setara Berapa Sendok? Taruhannya: batas gula harian anjuran Kemenkes 50 gram dan label gizi." },
  { pillar: "environment", format: "koran_kinetik", topic: "Polusi PM2.5 Jabodetabek: Kita Ngerokok Pasif Berapa Batang Sehari? Taruhannya: hitungan setara rokok dari kadar PM2.5 dan biaya kesehatannya." },
  { pillar: "tech", format: "koran_kinetik", topic: "Data Bocor Lagi: Kenapa NIK Kita Bisa Dipakai Pinjol Orang Lain? Taruhannya: UU Pelindungan Data Pribadi dan cara cek data bocor." },
  { pillar: "economy", format: "comedy_debate", topic: "Langganan Semua Aplikasi: Bayar Terus Tapi Nggak Pernah Punya Apa-apa? Taruhannya: total biaya langganan setahun lawan sekali beli." },
  { pillar: "society", format: "comedy_debate", topic: "Hoaks di Grup WA Keluarga: Kenapa Om dan Tante Lebih Percaya Pesan Berantai? Taruhannya: bias konfirmasi dan efek kebenaran ilusi." },
  { pillar: "consumer", format: "koran_kinetik", topic: "Klaim Asuransi Ditolak: Jebakannya di Halaman yang Nggak Pernah Kita Baca? Taruhannya: masa tunggu, pengecualian, dan hak mengadu ke OJK." },
  { pillar: "civic", format: "koran_kinetik", topic: "Lembur Nggak Dibayar: Hak Pekerja yang Banyak Orang Nggak Tahu? Taruhannya: aturan upah lembur di PP 35/2021 dan cara menagihnya." },
  { pillar: "health", format: "comedy_debate", topic: "Utang Tidur Dibayar Pas Weekend: Beneran Lunas atau Cuma Ilusi? Taruhannya: riset kurang tidur kronis dan risiko jantung, fokus, dan berat badan." },
  { pillar: "tech", format: "comedy_debate", topic: "Doomscrolling Jam 2 Pagi: Siapa yang Untung dari Jempol Kita? Taruhannya: model bisnis atensi dan infinite scroll yang sengaja tanpa ujung." },
  { pillar: "consumer", format: "comedy_debate", topic: "Tombol Berhenti Langganan Selalu Diumpetin: Kebetulan atau Dark Pattern? Taruhannya: desain aplikasi yang sengaja bikin susah batal." },
  { pillar: "society", format: "comedy_debate", topic: "Ribuan Followers Tapi Kesepian: Kenapa Kota Besar Bikin Kita Makin Sendiri? Taruhannya: riset kesepian dan dampaknya ke kesehatan." },
  { pillar: "economy", format: "koran_kinetik", topic: "Gaji UMR Lawan Harga Rumah Jabodetabek: Berapa Tahun Nabung Buat DP? Taruhannya: hitungan DP dan cicilan lawan UMR 2025." },
  { pillar: "health", format: "koran_kinetik", topic: "Wadah Plastik Dipanaskan di Microwave: Makan Siang Plus Mikroplastik? Taruhannya: riset pelepasan mikroplastik saat plastik dipanaskan." },
];

/**
 * Bank topics for a run of slots in time order, the bank's own order first (its first topics are the editorial
 * picks): each suited to its slot's format, never the pillar of the slot before (`prev`: the pillar just before the
 * run), pillars not yet used in the run preferred, and never a recent subject or an earlier pick. Null where nothing
 * fits.
 */
export function bankSequence(formats: EpisodeFormat[], recent: string[], prev: PillarId | null = null): (BankTopic | null)[] {
  const used: string[] = [...recent];
  const pillars: PillarId[] = [];
  let last = prev;
  return formats.map((f) => {
    const fmt: EpisodeFormat = f === "affiliate" ? "comedy_debate" : f;
    const ok = TOPIC_BANK.filter((t) => t.pillar !== last && !used.some((u) => sameSubject(t.topic, u)));
    const pick = ok.find((t) => t.format === fmt && !pillars.includes(t.pillar)) ?? ok.find((t) => t.format === fmt) ?? ok.find((t) => pillarById(t.pillar)!.formats.includes(fmt)) ?? null;
    if (pick) {
      used.push(pick.topic);
      pillars.push(pick.pillar);
      last = pick.pillar;
    }
    return pick;
  });
}

/**
 * Bank topics for slots (same order as `slots`): each suited to its slot's format, in its pillar, never repeating a
 * recent subject or another pick. Null where the bank has nothing left that fits.
 */
export function bankTopics(slots: { format: EpisodeFormat; pillar: PillarId }[], recent: string[]): (BankTopic | null)[] {
  const used: string[] = [...recent];
  return slots.map((s) => {
    const fmt: EpisodeFormat = s.format === "affiliate" ? "comedy_debate" : s.format;
    const fits = (t: BankTopic) => !used.some((u) => sameSubject(t.topic, u));
    const pick =
      TOPIC_BANK.find((t) => t.pillar === s.pillar && t.format === fmt && fits(t)) ??
      TOPIC_BANK.find((t) => t.pillar === s.pillar && fits(t)) ??
      TOPIC_BANK.find((t) => t.format === fmt && fits(t)) ??
      null;
    if (pick) used.push(pick.topic);
    return pick;
  });
}
