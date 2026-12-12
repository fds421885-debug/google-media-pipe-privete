import { useState } from "react";
import { Check, Copy, Trash2 } from "lucide-react";
import type { SavedSession } from "../types/studio";

interface SavedHistorySectionProps {
  sessions: SavedSession[];
  onDeleteSession: (id: string) => void;
}

export function SavedHistorySection({
  sessions,
  onDeleteSession,
}: SavedHistorySectionProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (session: SavedSession) => {
    try {
      await navigator.clipboard.writeText(session.text);
      setCopiedId(session.id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-12">
      {/* How MediaPipe Smart Verification Works */}
      <section id="how-it-works" className="border-t border-slate-200 pt-10">
        <div className="mb-6 max-w-2xl">
          <h2 className="font-display text-2xl font-bold text-slate-900">
            كيف يستفيد التحويل الصوتي من Google MediaPipe مجاناً
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            يعمل النظام بالكامل في المتصفح مجاناً دون الحاجة لأي API مدفوع، مع
            دمج إشارات الرؤية والصوت من MediaPipe لزيادة الدقة ومنع الضوضاء.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-teal-700">01. تتبع الشفاه</p>
            <h3 className="mt-1.5 font-display text-base font-bold text-slate-900">
              التأكد من المتحدث (FaceLandmarker)
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              يرصد MediaPipe حركة الشفاه والفك لحظياً؛ فإذا تحدث شخص آخر في
              الخلفية بينما شفتاك ثابتتان يتم استبعاد الصوت تلقائياً.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-teal-700">02. تصنيف الصوت</p>
            <h3 className="mt-1.5 font-display text-base font-bold text-slate-900">
              تحليل YAMNet وفترات التوقف
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              يميز نموذج MediaPipe AudioClassifier الكلام البشري عن الضوضاء،
              ويقيس التوقفات لتنسيق الفواصل والنقاط وعلامات الاستفهام (؟).
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-medium text-teal-700">03. أوامر ذكية</p>
            <h3 className="mt-1.5 font-display text-base font-bold text-slate-900">
              تحكم صوتي مؤكد بالشفاه
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              قل «سطر جديد» أو «تراجع» أو «نسخ النص» أو «مسح الكل» وسيُنفذ الأمر
              فوراً بعد تأكد MediaPipe أنك أنت المتحدث أمام الكاميرا.
            </p>
          </div>
        </div>
      </section>

      {/* Saved Sessions History */}
      <section id="history" className="border-t border-slate-200 pt-10">
        <div className="mb-6 flex items-baseline justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-slate-900">
              السجل المحفوظ
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              النصوص التي قمت بحفظها محلياً في هذا المتصفح.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {sessions.length} جلسة
          </span>
        </div>

        {sessions.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-700">
              لا توجد نصوص محفوظة بعد
            </p>
            <p className="mt-1 text-xs text-slate-500">
              بعد التحدث وتحويل كلامك لنص، اضغط على زر «حفظ في السجل» لإضافته هنا.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {sessions.map((session) => (
              <article
                key={session.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{session.createdAt}</span>
                    <span aria-hidden="true">·</span>
                    <span>{session.languageLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {session.wordCount} كلمة
                    </span>
                  </div>
                  <p
                    dir="auto"
                    className="text-sm leading-relaxed text-slate-800 whitespace-pre-wrap"
                  >
                    {session.text}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(session)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {copiedId === session.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                        <span>تم النسخ</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>نسخ</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSession(session.id)}
                    aria-label="حذف الجلسة"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
