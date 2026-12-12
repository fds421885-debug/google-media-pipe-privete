import { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Command,
  Copy,
  Download,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  SUPPORTED_LANGUAGES,
  type TranscriptSegment,
  type TranscriptionEngine,
} from "../types/studio";

interface TranscriptPanelProps {
  isActive: boolean;
  isInIframe: boolean;
  engine: TranscriptionEngine;
  webSpeechSupported: boolean;
  language: string;
  requireLipSync: boolean;
  smartPunctuation: boolean;
  enableVoiceCommands: boolean;
  connectionState: "idle" | "connecting" | "listening" | "error";
  isCapturingSpeech: boolean;
  isProcessingChunk: boolean;
  whisperProgress: number | null;
  whisperReady: boolean;
  whisperDevice: "webgpu" | "wasm" | null;
  errorMessage: string | null;
  lastVerificationNote: string | null;
  filteredSnippets: string[];
  segments: TranscriptSegment[];
  interimText: string;
  onChangeEngine: (engine: TranscriptionEngine) => void;
  onChangeLanguage: (lang: string) => void;
  onToggleLipSync: () => void;
  onToggleSmartPunctuation: () => void;
  onToggleVoiceCommands: () => void;
  onRestoreSnippet: (snippet: string) => void;
  onRetrySpeech: () => void;
  onUpdateSegment: (id: string, nextText: string) => void;
  onDeleteSegment: (id: string) => void;
  onClear: () => void;
  onSaveSession: () => void;
}

export function TranscriptPanel({
  isActive,
  isInIframe,
  engine,
  webSpeechSupported,
  language,
  requireLipSync,
  smartPunctuation,
  enableVoiceCommands,
  connectionState,
  isCapturingSpeech,
  isProcessingChunk,
  whisperProgress,
  whisperReady,
  whisperDevice,
  errorMessage,
  lastVerificationNote,
  filteredSnippets,
  segments,
  interimText,
  onChangeEngine,
  onChangeLanguage,
  onToggleLipSync,
  onToggleSmartPunctuation,
  onToggleVoiceCommands,
  onRestoreSnippet,
  onRetrySpeech,
  onUpdateSegment,
  onDeleteSegment,
  onClear,
  onSaveSession,
}: TranscriptPanelProps) {
  const [copiedAll, setCopiedAll] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [segments.length, interimText, isCapturingSpeech, isProcessingChunk]);

  const fullText = [
    ...segments.map((s) => (s.isLineBreak ? "\n" : s.text)),
    ...(interimText.trim() ? [interimText.trim()] : []),
  ]
    .join(" ")
    .replace(/ *\n */g, "\n")
    .trim();

  const handleCopyAll = async () => {
    if (!fullText) return;
    try {
      await navigator.clipboard.writeText(fullText);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownloadTxt = () => {
    if (!fullText) return;
    const blob = new Blob([fullText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `transcript-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = () => {
    if (!fullText) return;
    onSaveSession();
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1800);
  };

  const startEdit = (seg: TranscriptSegment) => {
    setEditingId(seg.id);
    setEditingDraft(seg.text);
  };

  const commitEdit = (id: string) => {
    const trimmed = editingDraft.trim();
    if (trimmed) {
      onUpdateSegment(id, trimmed);
    }
    setEditingId(null);
  };

  const statusText = !isActive
    ? engine === "whisper-local" && whisperProgress !== null
      ? `جاري تجهيز محرك Moonshine المحلي مسبقاً (${whisperProgress}%)...`
      : engine === "whisper-local" && whisperReady
      ? "محرك Moonshine السريع جاهز (27MB · 0.25ث) · افتح الكاميرا"
      : "مجاني بالكامل 100% بدون أي API · جاهز للبدء"
    : engine === "whisper-local" && whisperProgress !== null
    ? `جاري تحميل محرك Moonshine السريع (${whisperProgress}%)...`
    : isCapturingSpeech
    ? "يلتقط كلامك الآن..."
    : isProcessingChunk
    ? "جاري كتابة الجملة فوراً..."
    : connectionState === "connecting"
    ? "جاري تشغيل الاستماع المباشر..."
    : connectionState === "listening"
    ? engine === "web-speech"
      ? "يستمع مباشرة كلمة بكلمة · مجاني وبدون API"
      : whisperReady
      ? `يستمع محلياً بـ Moonshine (${whisperDevice === "webgpu" ? "WebGPU" : "WASM"}) · بدون API`
      : "يستمع محلياً في المتصفح · بدون API"
    : connectionState === "error"
    ? "تعذر الاستماع — راجع التنبيه"
    : "متوقف";

  return (
    <section
      aria-label="لوحة تحويل الكلام إلى نص"
      className="flex h-full flex-col rounded-xl border border-slate-200 bg-white"
    >
      {/* Panel Header */}
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              النص الذكي المباشر
            </h2>
            <p className="text-xs text-slate-500">{statusText}</p>
          </div>

          <select
            aria-label="لغة الكلام"
            value={language}
            onChange={(e) => onChangeLanguage(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            {SUPPORTED_LANGUAGES.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* 100% Free Local Engine Switcher */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            disabled={!webSpeechSupported}
            onClick={() => onChangeEngine("web-speech")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
              engine === "web-speech"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            } disabled:opacity-45 disabled:cursor-not-allowed`}
          >
            محرك المتصفح الفوري (مباشر)
          </button>
          <button
            type="button"
            onClick={() => onChangeEngine("whisper-local")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
              engine === "whisper-local"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Moonshine السريع (محلي)
          </button>
        </div>

        {/* First-time Moonshine model download progress bar */}
        {engine === "whisper-local" && whisperProgress !== null && (
          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex items-center justify-between text-xs text-slate-700">
              <span>تحميل نموذج Moonshine الخفيف 27MB (يُحفظ في المتصفح)</span>
              <span className="font-mono tabular-nums font-semibold">
                {whisperProgress}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-teal-600 transition-all duration-150"
                style={{ width: `${whisperProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Smart MediaPipe Intelligence Toggles */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleLipSync}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              requireLipSync
                ? "border-teal-200 bg-teal-50 text-teal-800"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>منع الضوضاء بالشفاه</span>
          </button>

          <button
            type="button"
            onClick={onToggleSmartPunctuation}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              smartPunctuation
                ? "border-teal-200 bg-teal-50 text-teal-800"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ترقيم تلقائي</span>
          </button>

          <button
            type="button"
            onClick={onToggleVoiceCommands}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              enableVoiceCommands
                ? "border-teal-200 bg-teal-50 text-teal-800"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Command className="h-3.5 w-3.5" aria-hidden="true" />
            <span>أوامر صوتية</span>
          </button>
        </div>

        {isInIframe && webSpeechSupported && typeof window !== "undefined" && !lastVerificationNote && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
            <span>النافذة المدمجة تستخدم Moonshine المحلي السريع.</span>
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-teal-800 underline hover:text-teal-950 shrink-0"
            >
              افتح في تبويب مستقل
            </a>
          </div>
        )}

        {lastVerificationNote && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1.5">
            <p>{lastVerificationNote}</p>
            {isInIframe && webSpeechSupported && typeof window !== "undefined" && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block font-semibold text-teal-800 underline hover:text-teal-950"
              >
                فتح في نافذة مستقلة للتعرف الفوري كلمة بكلمة
              </a>
            )}
            {filteredSnippets.length > 0 && (
              <button
                type="button"
                onClick={() => onRestoreSnippet(filteredSnippets[0])}
                className="block font-semibold text-teal-800 underline hover:text-teal-950 cursor-pointer"
              >
                إضافة «{filteredSnippets[0]}» للنص
              </button>
            )}
          </div>
        )}

        {errorMessage && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
            <span>{errorMessage}</span>
            {isActive && (
              <button
                type="button"
                onClick={onRetrySpeech}
                className="inline-flex items-center gap-1 rounded bg-white px-2.5 py-1 font-medium text-rose-800 border border-rose-200 hover:bg-rose-100 cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>إعادة المحاولة</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live Transcript Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-3 min-h-[300px] max-h-[460px]">
        {segments.length === 0 &&
        !interimText.trim() &&
        !isCapturingSpeech &&
        !isProcessingChunk ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-slate-700">
              {isActive
                ? engine === "whisper-local" && whisperProgress !== null
                  ? "بمجرد اكتمال تحميل النموذج يمكنك التحدث وسيتعرف على كلامك محلياً..."
                  : "تحدث الآن أمام الكاميرا وسيظهر الكلام مباشرة..."
                : "سيظهر كلامك هنا مباشرة فور فتح الكاميرا والحديث"}
            </p>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-500">
              يعمل مجاناً بالكامل 100% بدون أي API، مع تتبع الشفاه عبر Google
              MediaPipe.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {segments.map((seg) =>
              seg.isLineBreak ? (
                <div
                  key={seg.id}
                  className="flex items-center justify-between py-2 text-xs text-slate-400"
                >
                  <span>سطر جديد · {seg.timestamp}</span>
                  <button
                    type="button"
                    onClick={() => onDeleteSegment(seg.id)}
                    aria-label="حذف الفاصل"
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div key={seg.id} className="group py-3 first:pt-1">
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono tabular-nums">{seg.timestamp}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          seg.lipVerified && seg.audioSpeechVerified
                            ? "text-teal-700 font-medium"
                            : seg.lipVerified
                            ? "text-teal-700"
                            : "text-slate-500"
                        }
                      >
                        {seg.lipVerified && seg.audioSpeechVerified
                          ? "تأكيد: شفاه + صوت"
                          : seg.lipVerified
                          ? "تأكيد: حركة الشفاه"
                          : "التقاط صوتي"}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {seg.confidence}%
                      </span>
                    </div>

                    <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => startEdit(seg)}
                        aria-label="تعديل النص"
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSegment(seg.id)}
                        aria-label="حذف الفقرة"
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {editingId === seg.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        dir="auto"
                        value={editingDraft}
                        onChange={(e) => setEditingDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitEdit(seg.id);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        autoFocus
                        className="w-full rounded-lg border border-teal-500 px-2.5 py-1.5 text-sm text-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => commitEdit(seg.id)}
                        className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer shrink-0"
                      >
                        حفظ
                      </button>
                    </div>
                  ) : (
                    <p
                      dir="auto"
                      className="text-base leading-relaxed text-slate-900"
                    >
                      {seg.text}
                    </p>
                  )}
                </div>
              )
            )}

            {(interimText.trim() || isCapturingSpeech || isProcessingChunk) && (
              <div className="mt-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2.5">
                <div className="mb-1 text-xs font-medium text-teal-800">
                  {interimText.trim()
                    ? "يُكتب الآن مباشرة..."
                    : isCapturingSpeech
                    ? "يلتقط صوتك الآن..."
                    : "جاري تفريغ الجملة محلياً..."}
                </div>
                {interimText.trim() && (
                  <p
                    dir="auto"
                    className="text-base leading-relaxed text-slate-900"
                  >
                    {interimText}
                  </p>
                )}
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 rounded-b-xl">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyAll}
            disabled={!fullText}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
          >
            {copiedAll ? (
              <>
                <Check className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                <span>تم النسخ</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>نسخ النص</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={!fullText}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
          >
            {savedFeedback ? (
              <>
                <Check className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                <span>تم الحفظ</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>حفظ في السجل</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadTxt}
            disabled={!fullText}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>تنزيل TXT</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClear}
          disabled={!fullText}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>مسح</span>
        </button>
      </div>
    </section>
  );
}
