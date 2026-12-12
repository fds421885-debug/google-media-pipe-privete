import type {
  MediaPipeAudioMetrics,
  MediaPipeVisionMetrics,
} from "../types/studio";

interface MediaPipeMetricsStripProps {
  isActive: boolean;
  visionMetrics: MediaPipeVisionMetrics;
  audioMetrics: MediaPipeAudioMetrics;
  wordCount: number;
  filteredNoiseCount: number;
  elapsedSec: number;
}

function formatDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function MediaPipeMetricsStrip({
  isActive,
  visionMetrics,
  audioMetrics,
  wordCount,
  filteredNoiseCount,
  elapsedSec,
}: MediaPipeMetricsStripProps) {
  const dualVerified =
    visionMetrics.isVisuallySpeaking && audioMetrics.isSpeechAudio;

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-xs text-slate-500">التحقق الثنائي (MediaPipe)</p>
        <p
          className={`mt-1 text-sm font-semibold ${
            !isActive
              ? "text-slate-900"
              : dualVerified
              ? "text-teal-700"
              : visionMetrics.faceDetected
              ? "text-slate-900"
              : "text-amber-700"
          }`}
        >
          {!isActive
            ? "متوقف"
            : visionMetrics.loading
            ? "جاري التهيئة"
            : dualVerified
            ? "متحدث مؤكد"
            : visionMetrics.faceDetected
            ? "تم رصد الوجه"
            : "الوجه غير ظاهر"}
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-xs text-slate-500">نشاط الشفاه والفك</p>
        <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
          {isActive ? `${visionMetrics.lipActivityScore}%` : "0%"}
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-xs text-slate-500">تصنيف الصوت (YAMNet)</p>
        <p className="mt-1 truncate text-sm font-semibold text-slate-900">
          {isActive
            ? `${audioMetrics.topCategoryAr}${
                audioMetrics.confidence > 0 ? ` (${audioMetrics.confidence}%)` : ""
              }`
            : "في الانتظار"}
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-xs text-slate-500">الكلمات · مستبعد · المدة</p>
        <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
          {wordCount} · {filteredNoiseCount} · {formatDuration(elapsedSec)}
        </p>
      </div>
    </div>
  );
}
