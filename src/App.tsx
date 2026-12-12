import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TopBar } from "./components/TopBar";
import { CameraStage } from "./components/CameraStage";
import { MediaPipeMetricsStrip } from "./components/MediaPipeMetricsStrip";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { SavedHistorySection } from "./components/SavedHistorySection";
import { useMediaPipeVision } from "./hooks/useMediaPipeVision";
import { useMediaPipeAudio } from "./hooks/useMediaPipeAudio";
import {
  isWebSpeechSupported,
  useSpeechTranscription,
} from "./hooks/useSpeechTranscription";
import {
  SUPPORTED_LANGUAGES,
  type SavedSession,
  type TranscriptionEngine,
} from "./types/studio";

const STORAGE_KEY_SESSIONS = "basira_saved_sessions_v1";

function loadSavedSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SESSIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSamplesForwardRef = useRef<((samples: Float32Array) => void) | null>(
    null
  );

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isActive, setIsActive] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [mirrored, setMirrored] = useState(true);
  const [showFullMesh, setShowFullMesh] = useState(false);
  const [showCaptionsOnVideo, setShowCaptionsOnVideo] = useState(true);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");

  const webSpeechAvailable = useMemo(() => isWebSpeechSupported(), []);
  const isInIframe = useMemo(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);
  const [engine, setEngine] = useState<TranscriptionEngine>(() =>
    !isInIframe && isWebSpeechSupported() ? "web-speech" : "whisper-local"
  );
  const [language, setLanguage] = useState<string>("ar-EG");
  const [requireLipSync, setRequireLipSync] = useState<boolean>(false);
  const [smartPunctuation, setSmartPunctuation] = useState<boolean>(true);
  const [enableVoiceCommands, setEnableVoiceCommands] = useState<boolean>(true);
  const [switchNotice, setSwitchNotice] = useState<string | null>(null);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>(() =>
    loadSavedSessions()
  );

  useEffect(() => {
    if (!isActive) return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isActive]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SESSIONS, JSON.stringify(savedSessions));
    } catch {
      // Ignore storage quota issues
    }
  }, [savedSessions]);

  const {
    visionMetrics,
    isVisionReadyRef,
    isFaceDetectedRef,
    isVisuallySpeakingRef,
    lastLipActiveAtRef,
    lastPauseDurationMsRef,
  } = useMediaPipeVision({
    videoRef,
    canvasRef,
    isActive,
    mirrored,
    showFullMesh,
  });

  const forwardAudioSamples = useCallback((samples: Float32Array) => {
    audioSamplesForwardRef.current?.(samples);
  }, []);

  const { audioMetrics, lastSpeechAudioAtRef, isSpeechAudioRef } =
    useMediaPipeAudio({
      stream,
      isActive,
      audioContextRef: audioCtxRef,
      onAudioSamples16k: forwardAudioSamples,
    });

  const handleAudioCaptureConflict = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach((track) => {
        track.stop();
        streamRef.current?.removeTrack(track);
      });
      setStream(new MediaStream(streamRef.current.getVideoTracks()));
    }
  }, []);

  const handleAutoSwitchEngine = useCallback(
    (next: TranscriptionEngine, notice: string) => {
      setEngine(next);
      setSwitchNotice(notice);
    },
    []
  );

  const {
    segments,
    interimText,
    connectionState,
    errorMessage,
    filteredNoiseCount,
    filteredSnippets,
    lastVerificationNote,
    isCapturingSpeech,
    isProcessingChunk,
    whisperProgress,
    whisperReady,
    whisperDevice,
    preloadLocalEngine,
    prepareSpeechOnUserGesture,
    stopCurrentWebSpeech,
    handleAudioSamples16k,
    clearTranscript,
    restoreFilteredSnippet,
    retrySpeech,
    updateSegmentText,
    deleteSegment,
  } = useSpeechTranscription({
    isActive,
    engine,
    language,
    requireLipSync,
    smartPunctuation,
    enableVoiceCommands,
    isVisionReadyRef,
    isFaceDetectedRef,
    isVisuallySpeakingRef,
    isSpeechAudioRef,
    lastLipActiveAtRef,
    lastSpeechAudioAtRef,
    lastPauseDurationMsRef,
    onAutoSwitchEngine: handleAutoSwitchEngine,
    onAudioCaptureConflict: handleAudioCaptureConflict,
  });

  useEffect(() => {
    if (engine === "whisper-local") {
      preloadLocalEngine();
    }
  }, [engine, preloadLocalEngine]);

  useEffect(() => {
    audioSamplesForwardRef.current = handleAudioSamples16k;
  }, [handleAudioSamples16k]);

  const stopMediaStream = useCallback(() => {
    stopCurrentWebSpeech();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
    setIsActive(false);
  }, [stopCurrentWebSpeech]);

  const startSession = useCallback(
    async (overrideDeviceId?: string) => {
      if (isStarting) return;
      setIsStarting(true);
      setCameraError(null);
      setSwitchNotice(null);

      // Unlock AudioContext & start Web Speech synchronously inside the click gesture
      try {
        if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext })
              .webkitAudioContext;
          try {
            audioCtxRef.current = new AudioCtx({ sampleRate: 16000 });
          } catch {
            audioCtxRef.current = new AudioCtx();
          }
        }
        if (audioCtxRef.current.state === "suspended") {
          audioCtxRef.current.resume().catch(() => {});
        }
      } catch {
        // Ignore AudioContext pre-unlock errors
      }

      if (engine === "web-speech") {
        prepareSpeechOnUserGesture();
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      try {
        const deviceIdToUse = overrideDeviceId ?? selectedDeviceId;
        const videoConstraints: MediaTrackConstraints = {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(deviceIdToUse
            ? { deviceId: { exact: deviceIdToUse } }
            : { facingMode: "user" }),
        };

        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        streamRef.current = mediaStream;
        setStream(mediaStream);

        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
          await videoRef.current.play();
        }

        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = allDevices.filter((d) => d.kind === "videoinput");
        setDevices(videoInputs);
        if (!deviceIdToUse && videoInputs[0]?.deviceId) {
          setSelectedDeviceId(videoInputs[0].deviceId);
        }

        setElapsedSec(0);
        setIsActive(true);
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError(
            "يرجى السماح للمتصفح بالوصول إلى الكاميرا والميكروفون من شريط العنوان ثم المحاولة مجدداً."
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError(
            "لم يتم العثور على كاميرا أو ميكروفون متصل بهذا الجهاز."
          );
        } else {
          setCameraError(
            "حدث خطأ أثناء تشغيل الكاميرا أو الميكروفون. تأكد من عدم استخدامها في تطبيق آخر."
          );
        }
        stopMediaStream();
      } finally {
        setIsStarting(false);
      }
    },
    [
      engine,
      isStarting,
      prepareSpeechOnUserGesture,
      selectedDeviceId,
      stopMediaStream,
    ]
  );

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const handleToggleSession = () => {
    if (isActive) {
      stopMediaStream();
    } else {
      startSession();
    }
  };

  const handleSelectDevice = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    if (isActive) {
      startSession(deviceId);
    }
  };

  const wordCount = useMemo(() => {
    const combined = [
      ...segments.filter((s) => !s.isLineBreak).map((s) => s.text),
      ...(interimText.trim() ? [interimText.trim()] : []),
    ]
      .join(" ")
      .trim();
    if (!combined) return 0;
    return combined.split(/\s+/).length;
  }, [segments, interimText]);

  const liveCaptionText = useMemo(() => {
    if (interimText.trim()) return interimText.trim();
    const last = [...segments].reverse().find((s) => !s.isLineBreak);
    return last ? last.text : "";
  }, [interimText, segments]);

  const handleSaveSession = () => {
    const combinedText = [
      ...segments.map((s) => (s.isLineBreak ? "\n" : s.text)),
      ...(interimText.trim() ? [interimText.trim()] : []),
    ]
      .join(" ")
      .replace(/ *\n */g, "\n")
      .trim();

    if (!combinedText) return;

    const langObj = SUPPORTED_LANGUAGES.find((l) => l.code === language);
    const entry: SavedSession = {
      id: `${Date.now()}`,
      createdAt: new Date().toLocaleString("ar-EG", {
        dateStyle: "medium",
        timeStyle: "short",
      }),
      languageLabel: langObj?.label ?? language,
      durationSec: elapsedSec,
      wordCount,
      text: combinedText,
    };

    setSavedSessions((prev) => [entry, ...prev]);
  };

  const handleDeleteSavedSession = (id: string) => {
    setSavedSessions((prev) => prev.filter((s) => s.id !== id));
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar
        isActive={isActive}
        isStarting={isStarting}
        onToggleSession={handleToggleSession}
      />

      <main className="mx-auto max-w-7xl px-6 py-8">
        <section id="studio" className="mb-6">
          <h1
            className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
            style={{ textWrap: "balance" }}
          >
            تحدث أمام الكاميرا وحوّل كلامك إلى نص مجاناً بدون API
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            يعمل بالكامل داخل متصفحك باستخدام Google MediaPipe للوجه والشفاه
            ومحرك Moonshine السريع / المتصفح لتحويل كلامك إلى نص فوراً مجاناً.
          </p>
        </section>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
          <div className="flex flex-col gap-4 lg:col-span-7">
            <CameraStage
              videoRef={videoRef}
              canvasRef={canvasRef}
              isActive={isActive}
              isStarting={isStarting}
              cameraError={cameraError}
              mirrored={mirrored}
              showFullMesh={showFullMesh}
              showCaptionsOnVideo={showCaptionsOnVideo}
              devices={devices}
              selectedDeviceId={selectedDeviceId}
              onSelectDevice={handleSelectDevice}
              onToggleMirror={() => setMirrored((v) => !v)}
              onToggleFullMesh={() => setShowFullMesh((v) => !v)}
              onToggleCaptions={() => setShowCaptionsOnVideo((v) => !v)}
              onStartSession={() => startSession()}
              visionMetrics={visionMetrics}
              audioMetrics={audioMetrics}
              liveCaptionText={liveCaptionText}
            />

            <MediaPipeMetricsStrip
              isActive={isActive}
              visionMetrics={visionMetrics}
              audioMetrics={audioMetrics}
              wordCount={wordCount}
              filteredNoiseCount={filteredNoiseCount}
              elapsedSec={elapsedSec}
            />
          </div>

          <div className="lg:col-span-5">
            <TranscriptPanel
              isActive={isActive}
              isInIframe={isInIframe}
              engine={engine}
              webSpeechSupported={webSpeechAvailable}
              language={language}
              requireLipSync={requireLipSync}
              smartPunctuation={smartPunctuation}
              enableVoiceCommands={enableVoiceCommands}
              connectionState={connectionState}
              isCapturingSpeech={isCapturingSpeech}
              isProcessingChunk={isProcessingChunk}
              whisperProgress={whisperProgress}
              whisperReady={whisperReady}
              whisperDevice={whisperDevice}
              errorMessage={errorMessage}
              lastVerificationNote={lastVerificationNote ?? switchNotice}
              filteredSnippets={filteredSnippets}
              segments={segments}
              interimText={interimText}
              onChangeEngine={(next) => {
                setSwitchNotice(null);
                setEngine(next);
              }}
              onChangeLanguage={setLanguage}
              onToggleLipSync={() => setRequireLipSync((v) => !v)}
              onToggleSmartPunctuation={() => setSmartPunctuation((v) => !v)}
              onToggleVoiceCommands={() => setEnableVoiceCommands((v) => !v)}
              onRestoreSnippet={restoreFilteredSnippet}
              onRetrySpeech={retrySpeech}
              onUpdateSegment={updateSegmentText}
              onDeleteSegment={deleteSegment}
              onClear={clearTranscript}
              onSaveSession={handleSaveSession}
            />
          </div>
        </div>

        <div className="mt-14">
          <SavedHistorySection
            sessions={savedSessions}
            onDeleteSession={handleDeleteSavedSession}
          />
        </div>
      </main>
    </div>
  );
}
