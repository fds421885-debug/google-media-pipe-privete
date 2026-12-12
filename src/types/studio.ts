export type TranscriptionEngine = "whisper-local" | "web-speech";

export interface LanguageOption {
  code: string;
  whisperLang: string;
  label: string;
  shortLabel: string;
  dir: "rtl" | "ltr";
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: "ar-EG", whisperLang: "arabic", label: "العربية (مصر)", shortLabel: "مصرية", dir: "rtl" },
  { code: "ar-SA", whisperLang: "arabic", label: "العربية (السعودية)", shortLabel: "سعودية", dir: "rtl" },
  { code: "ar-AE", whisperLang: "arabic", label: "العربية (الإمارات)", shortLabel: "إماراتية", dir: "rtl" },
  { code: "ar-MA", whisperLang: "arabic", label: "العربية (المغرب)", shortLabel: "مغربية", dir: "rtl" },
  { code: "ar", whisperLang: "arabic", label: "العربية الفصحى", shortLabel: "فصحى", dir: "rtl" },
  { code: "en-US", whisperLang: "english", label: "English (US)", shortLabel: "EN", dir: "ltr" },
  { code: "fr-FR", whisperLang: "french", label: "Français", shortLabel: "FR", dir: "ltr" },
];

export interface TranscriptSegment {
  id: string;
  text: string;
  timestamp: string;
  lipVerified: boolean;
  audioSpeechVerified: boolean;
  confidence: number; // 0-100
  isLineBreak?: boolean;
}

export interface MediaPipeVisionMetrics {
  ready: boolean;
  loading: boolean;
  error: string | null;
  faceDetected: boolean;
  lipAperture: number; // 0-100
  isVisuallySpeaking: boolean;
  lipActivityScore: number; // 0-100 sliding window activity
  lastSilenceMs: number;
  fps: number;
}

export interface MediaPipeAudioMetrics {
  ready: boolean;
  volumeLevel: number; // 0-100
  waveform: number[]; // 28 normalized bars 0-100
  topCategory: string;
  topCategoryAr: string;
  confidence: number; // 0-100
  isSpeechAudio: boolean;
}

export interface SavedSession {
  id: string;
  createdAt: string;
  languageLabel: string;
  durationSec: number;
  wordCount: number;
  text: string;
}
