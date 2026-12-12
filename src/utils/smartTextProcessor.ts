export type VoiceCommandAction =
  | { type: "new-line"; feedback: string }
  | { type: "undo"; feedback: string }
  | { type: "clear"; feedback: string }
  | { type: "copy"; feedback: string };

const ARABIC_QUESTION_PREFIXES = [
  "هل",
  "ليه",
  "ليش",
  "لماذا",
  "ازاي",
  "إزاي",
  "كيف",
  "فين",
  "وين",
  "أين",
  "اين",
  "امتى",
  "إمتى",
  "متى",
  "مين",
  "من هو",
  "من هي",
  "ايه",
  "إيه",
  "شو",
  "ماذا",
  "ما هو",
  "ما هي",
  "كم",
  "كام",
  "بكام",
  "بكم",
  "أليس",
  "هو ينفع",
  "ينفع",
  "ممكن",
];

const ARABIC_QUESTION_SUFFIXES = [
  "ولا لأ",
  "ولا لا",
  "صح",
  "ولا إيه",
  "ولا ايه",
  "ليه",
  "إزاي",
  "ازاي",
  "فين",
  "امتى",
  "إمتى",
  "بكام",
];

const ENGLISH_QUESTION_PREFIXES = [
  "what",
  "why",
  "how",
  "where",
  "when",
  "who",
  "whom",
  "whose",
  "which",
  "is it",
  "is there",
  "are you",
  "are there",
  "can you",
  "could you",
  "would you",
  "do you",
  "did you",
  "does it",
  "will you",
  "have you",
];

export function detectVoiceCommand(rawText: string): VoiceCommandAction | null {
  const normalized = rawText
    .trim()
    .toLowerCase()
    .replace(/[.,،؟?!]/g, "")
    .replace(/\s+/g, " ");

  if (
    normalized === "سطر جديد" ||
    normalized === "انزل سطر" ||
    normalized === "فقرة جديدة" ||
    normalized === "new line"
  ) {
    return { type: "new-line", feedback: "أمر صوتي: سطر جديد" };
  }

  if (
    normalized === "امسح اخر جمله" ||
    normalized === "امسح آخر جملة" ||
    normalized === "احذف اخر جمله" ||
    normalized === "احذف آخر جملة" ||
    normalized === "تراجع" ||
    normalized === "undo"
  ) {
    return { type: "undo", feedback: "أمر صوتي: تم التراجع عن آخر جملة" };
  }

  if (
    normalized === "امسح الكل" ||
    normalized === "مسح الكل" ||
    normalized === "احذف الكل" ||
    normalized === "clear all"
  ) {
    return { type: "clear", feedback: "أمر صوتي: تم مسح النص" };
  }

  if (
    normalized === "انسخ النص" ||
    normalized === "نسخ النص" ||
    normalized === "copy text"
  ) {
    return { type: "copy", feedback: "أمر صوتي: تم نسخ النص" };
  }

  return null;
}

function isArabicText(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

function isQuestionPhrase(text: string): boolean {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  if (/[؟?]$/.test(trimmed)) return true;

  if (isArabicText(trimmed)) {
    const startsWithQ = ARABIC_QUESTION_PREFIXES.some(
      (p) => trimmed === p || trimmed.startsWith(`${p} `)
    );
    const endsWithQ = ARABIC_QUESTION_SUFFIXES.some(
      (s) => trimmed.endsWith(` ${s}`) || trimmed === s
    );
    return startsWithQ || endsWithQ;
  }

  return ENGLISH_QUESTION_PREFIXES.some(
    (p) => lower === p || lower.startsWith(`${p} `)
  );
}

function deduplicateAdjacentWords(text: string): string {
  const words = text.trim().split(/\s+/);
  if (words.length <= 1) return text.trim();

  const cleaned: string[] = [];
  for (const w of words) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev === w && w.length > 1) {
      continue;
    }
    cleaned.push(w);
  }
  return cleaned.join(" ");
}

export function formatSmartTranscript(
  rawText: string,
  options: {
    smartPunctuation: boolean;
    pauseDurationMs: number;
    langCode: string;
  }
): string {
  let text = deduplicateAdjacentWords(rawText);
  if (!text) return "";

  if (!options.smartPunctuation) {
    return text;
  }

  // Capitalize first letter for Latin languages
  const arabic = isArabicText(text) || options.langCode.startsWith("ar");
  if (!arabic && text.length > 0) {
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }

  // Clean spacing before punctuation
  text = text.replace(/\s+([.,،؟?!])/g, "$1");

  const alreadyPunctuated = /[.,،؟?!]$/.test(text);
  if (alreadyPunctuated) {
    return text;
  }

  if (isQuestionPhrase(text)) {
    return `${text}${arabic ? "؟" : "?"}`;
  }

  if (options.pauseDurationMs >= 1300 || text.split(/\s+/).length >= 7) {
    return `${text}.`;
  }

  if (options.pauseDurationMs >= 500) {
    return `${text}${arabic ? "،" : ","}`;
  }

  return text;
}
