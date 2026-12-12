import {
  Camera,
  FlipHorizontal2,
  Grid3X3,
  Mic,
  Subtitles,
  VideoOff,
} from "lucide-react";
import type {
  MediaPipeAudioMetrics,
  MediaPipeVisionMetrics,
} from "../types/studio";

interface CameraStageProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  isActive: boolean;
  isStarting: boolean;
  cameraError: string | null;
  mirrored: boolean;
  showFullMesh: boolean;
  showCaptionsOnVideo: boolean;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
  onToggleMirror: () => void;
  onToggleFullMesh: () => void;
  onToggleCaptions: () => void;
  onStartSession: () => void;
  visionMetrics: MediaPipeVisionMetrics;
  audioMetrics: MediaPipeAudioMetrics;
  liveCaptionText: string;
}

export function CameraStage({
  videoRef,
  canvasRef,
  isActive,
  isStarting,
  cameraError,
  mirrored,
  showFullMesh,
  showCaptionsOnVideo,
  devices,
  selectedDeviceId,
  onSelectDevice,
  onToggleMirror,
  onToggleFullMesh,
  onToggleCaptions,
  onStartSession,
  visionMetrics,
  audioMetrics,
  liveCaptionText,
}: CameraStageProps) {
  const dualConfirmed =
    visionMetrics.isVisuallySpeaking && audioMetrics.isSpeechAudio;

  const statusLabel = visionMetrics.loading
    ? "جاري تحميل MediaPipe..."
    : dualConfirmed
    ? "متحدث مؤكد (شفاه + صوت)"
    : visionMetrics.isVisuallySpeaking
    ? "حركة شفاه نشطة"
    : audioMetrics.isSpeechAudio && !visionMetrics.faceDetected
    ? "صوت خارجي دون وجه"
    : audioMetrics.isSpeechAudio
    ? "صوت دون حركة شفاه"
    : visionMetrics.faceDetected
    ? "تم رصد الوجه · في انتظار الكلام"
    : "في انتظار ظهور الوجه";

  return (
    <div className="flex flex-col gap-3">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        />

        <canvas
          ref={canvasRef}
          className={`h-full w-full object-cover ${isActive ? "block" : "hidden"}`}
        />

        {!isActive && (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-teal-400">
              {cameraError ? (
                <VideoOff className="h-6 w-6 text-rose-400" aria-hidden="true" />
              ) : (
                <Camera className="h-6 w-6" aria-hidden="true" />
              )}
            </div>

            {cameraError ? (
              <div className="max-w-md space-y-3">
                <h2 className="font-display text-lg font-semibold text-white">
                  تعذر الوصول إلى الكاميرا أو الميكروفون
                </h2>
                <p className="text-sm leading-relaxed text-slate-300">
                  {cameraError}
                </p>
                <button
                  type="button"
                  onClick={onStartSession}
                  disabled={isStarting}
                  className="mt-2 inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-500 cursor-pointer"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  <span>إعادة المحاولة</span>
                </button>
              </div>
            ) : (
              <div className="max-w-md space-y-3">
                <h2 className="font-display text-lg font-semibold text-white">
                  افتح الكاميرا وتحدث مجاناً بالكامل
                </h2>
                <p className="text-sm leading-relaxed text-slate-300">
                  يتحقق MediaPipe من حركة شفتيك وتصنيف صوتك محلياً في المتصفح
                  لمنع الضوضاء وتحويل كلامك فوراً إلى نص ذكي.
                </p>
                <button
                  type="button"
                  onClick={onStartSession}
                  disabled={isStarting}
                  className="mt-2 inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-500 cursor-pointer"
                >
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isStarting ? "جاري تشغيل الكاميرا..." : "تشغيل الكاميرا والميكروفون"}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {isActive && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/75 via-black/35 to-transparent px-4 py-3 text-xs text-slate-100">
              <div className="flex items-center gap-2">
                <span
                  className={`font-semibold ${
                    dualConfirmed
                      ? "text-teal-300"
                      : audioMetrics.isSpeechAudio && !visionMetrics.isVisuallySpeaking
                      ? "text-amber-300"
                      : "text-slate-100"
                  }`}
                >
                  {statusLabel}
                </span>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <span className="font-mono tabular-nums text-slate-200">
                  {visionMetrics.fps > 0 ? `${visionMetrics.fps} FPS` : "LIVE"}
                </span>
              </div>

              {visionMetrics.error && (
                <span className="text-amber-300">{visionMetrics.error}</span>
              )}
            </div>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-3 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-5 pt-12 pb-4">
              {showCaptionsOnVideo && liveCaptionText.trim() && (
                <p
                  dir="auto"
                  className="mx-auto max-w-2xl text-center text-base font-medium leading-relaxed text-white sm:text-lg"
                >
                  {liveCaptionText}
                </p>
              )}

              <div className="flex items-center justify-between gap-4">
                <div className="flex items-end gap-0.5 h-6" aria-hidden="true">
                  {audioMetrics.waveform.map((val, idx) => (
                    <span
                      key={idx}
                      style={{ height: `${Math.max(12, val)}%` }}
                      className={`w-1 rounded-sm transition-all duration-75 ${
                        dualConfirmed
                          ? "bg-teal-400"
                          : audioMetrics.isSpeechAudio || visionMetrics.isVisuallySpeaking
                          ? "bg-amber-300"
                          : "bg-slate-400/70"
                      }`}
                    />
                  ))}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-200">
                  <span>{audioMetrics.topCategoryAr}</span>
                  {audioMetrics.confidence > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {audioMetrics.confidence}%
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleFullMesh}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showFullMesh
                ? "bg-teal-50 text-teal-800 border border-teal-200"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-transparent"
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showFullMesh ? "شبكة الوجه الكاملة" : "تتبع الشفاه والوجه"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleMirror}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mirrored
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>عكس الصورة</span>
          </button>

          <button
            type="button"
            onClick={onToggleCaptions}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showCaptionsOnVideo
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Subtitles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>عرض النص على الكاميرا</span>
          </button>
        </div>

        {devices.length > 1 && (
          <select
            aria-label="اختيار الكاميرا"
            value={selectedDeviceId}
            onChange={(e) => onSelectDevice(e.target.value)}
            className="max-w-[200px] truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            {devices.map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `كاميرا ${index + 1}`}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
