import { useCallback, useEffect, useRef, useState } from "react";
import {
  type TranscriptSegment,
  type TranscriptionEngine,
} from "../types/studio";
import {
  detectVoiceCommand,
  formatSmartTranscript,
} from "../utils/smartTextProcessor";

function getLocalModelKey(langCode: string): "ar" | "en" | "fr" {
  if (langCode.startsWith("en")) return "en";
  if (langCode.startsWith("fr")) return "fr";
  return "ar";
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

export function isWebSpeechSupported(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function mergeFloat32Chunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

interface UseSpeechTranscriptionOptions {
  isActive: boolean;
  engine: TranscriptionEngine;
  language: string;
  requireLipSync: boolean;
  smartPunctuation: boolean;
  enableVoiceCommands: boolean;
  isVisionReadyRef: React.RefObject<boolean>;
  isFaceDetectedRef: React.RefObject<boolean>;
  isVisuallySpeakingRef: React.RefObject<boolean>;
  isSpeechAudioRef: React.RefObject<boolean>;
  lastLipActiveAtRef: React.RefObject<number>;
  lastSpeechAudioAtRef: React.RefObject<number>;
  lastPauseDurationMsRef: React.RefObject<number>;
  onAutoSwitchEngine?: (next: TranscriptionEngine, notice: string) => void;
  onAudioCaptureConflict?: () => void;
}

export function useSpeechTranscription({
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
  onAutoSwitchEngine,
  onAudioCaptureConflict,
}: UseSpeechTranscriptionOptions) {
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [interimText, setInterimText] = useState<string>("");
  const [connectionState, setConnectionState] = useState<
    "idle" | "connecting" | "listening" | "error"
  >("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [filteredNoiseCount, setFilteredNoiseCount] = useState(0);
  const [filteredSnippets, setFilteredSnippets] = useState<string[]>([]);
  const [lastVerificationNote, setLastVerificationNote] = useState<string | null>(
    null
  );
  const [isCapturingSpeech, setIsCapturingSpeech] = useState(false);
  const [isProcessingChunk, setIsProcessingChunk] = useState(false);
  const [whisperProgress, setWhisperProgress] = useState<number | null>(null);
  const [whisperReady, setWhisperReady] = useState(false);
  const [whisperDevice, setWhisperDevice] = useState<"webgpu" | "wasm" | null>(
    null
  );
  const [restartToken, setRestartToken] = useState(0);

  const workerRef = useRef<Worker | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const recognitionCleanupRef = useRef<(() => void) | null>(null);
  const recognitionLangRef = useRef<string>("");
  const recognitionPrestartedRef = useRef<boolean>(false);

  const isActiveRef = useRef(isActive);
  const engineRef = useRef(engine);
  const languageRef = useRef(language);
  const requireLipSyncRef = useRef(requireLipSync);
  const smartPunctuationRef = useRef(smartPunctuation);
  const enableVoiceCommandsRef = useRef(enableVoiceCommands);
  const segmentsRef = useRef(segments);
  const latestInterimRef = useRef<string>("");
  const fatalErrorRef = useRef<boolean>(false);
  const whisperReadyRef = useRef<boolean>(false);

  // Adaptive MediaPipe VAD buffers for fast local Moonshine/Whisper
  const preRollChunksRef = useRef<Float32Array[]>([]);
  const speechChunksRef = useRef<Float32Array[]>([]);
  const speechSamplesCountRef = useRef<number>(0);
  const speechPeakAmpRef = useRef<number>(0);
  const isCapturingSpeechRef = useRef<boolean>(false);
  const lastVoiceDetectedAtRef = useRef<number>(0);
  const lastPartialSentAtRef = useRef<number>(0);
  const noiseFloorRef = useRef<number>(0.005);
  const pendingJobsRef = useRef<number>(0);
  const partialJobActiveRef = useRef<boolean>(false);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    requireLipSyncRef.current = requireLipSync;
  }, [requireLipSync]);

  useEffect(() => {
    smartPunctuationRef.current = smartPunctuation;
  }, [smartPunctuation]);

  useEffect(() => {
    enableVoiceCommandsRef.current = enableVoiceCommands;
  }, [enableVoiceCommands]);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  useEffect(() => {
    whisperReadyRef.current = whisperReady;
  }, [whisperReady]);

  const handleFinalPhrase = useCallback(
    (rawText: string, confidence: number, bypassFilter = false) => {
      const cleaned = rawText.trim();
      if (!cleaned) return;

      const now = Date.now();
      const visionReady = Boolean(isVisionReadyRef.current);
      const facePresent = Boolean(isFaceDetectedRef.current);
      const lipMovedRecently =
        lastLipActiveAtRef.current > 0 &&
        now - lastLipActiveAtRef.current <= 3800;
      const lipVerified = facePresent && lipMovedRecently;
      const audioSpeechVerified =
        lastSpeechAudioAtRef.current > 0 &&
        now - lastSpeechAudioAtRef.current <= 3800;

      if (
        !bypassFilter &&
        requireLipSyncRef.current &&
        visionReady &&
        !lipVerified
      ) {
        setFilteredNoiseCount((c) => c + 1);
        setFilteredSnippets((prev) => [cleaned, ...prev].slice(0, 5));
        setLastVerificationNote(
          facePresent
            ? "تم استبعاد جملة لأن الشفاه لم تتحرك أثناءها (يمكنك إضافتها من الأسفل)"
            : "تم استبعاد صوت لأن الوجه لم يكن ظاهراً أمام الكاميرا"
        );
        return;
      }

      if (enableVoiceCommandsRef.current) {
        const command = detectVoiceCommand(cleaned);
        if (command) {
          setLastVerificationNote(command.feedback);
          if (command.type === "new-line") {
            setSegments((prev) => [
              ...prev,
              {
                id: `${Date.now()}-br`,
                text: "\n",
                timestamp: formatNowTime(),
                lipVerified,
                audioSpeechVerified,
                confidence,
                isLineBreak: true,
              },
            ]);
            return;
          }
          if (command.type === "undo") {
            setSegments((prev) => prev.slice(0, -1));
            return;
          }
          if (command.type === "clear") {
            setSegments([]);
            return;
          }
          if (command.type === "copy") {
            const allText = segmentsRef.current
              .map((s) => (s.isLineBreak ? "\n" : s.text))
              .join(" ")
              .replace(/ *\n */g, "\n")
              .trim();
            if (allText) {
              navigator.clipboard?.writeText(allText).catch(() => {});
            }
            return;
          }
        }
      }

      const pauseMs = lastPauseDurationMsRef.current;
      lastPauseDurationMsRef.current = 0;

      const formatted = formatSmartTranscript(cleaned, {
        smartPunctuation: smartPunctuationRef.current,
        pauseDurationMs: pauseMs,
        langCode: languageRef.current,
      });

      if (!formatted) return;

      const lastNonBreak = [...segmentsRef.current]
        .reverse()
        .find((s) => !s.isLineBreak);
      if (
        lastNonBreak &&
        lastNonBreak.text.replace(/[.,،؟?!]/g, "").trim() ===
          formatted.replace(/[.,،؟?!]/g, "").trim()
      ) {
        return;
      }

      setLastVerificationNote(null);
      setSegments((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          text: formatted,
          timestamp: formatNowTime(),
          lipVerified,
          audioSpeechVerified,
          confidence,
        },
      ]);
    },
    [
      isVisionReadyRef,
      isFaceDetectedRef,
      lastLipActiveAtRef,
      lastSpeechAudioAtRef,
      lastPauseDurationMsRef,
    ]
  );

  const flushPendingInterim = useCallback(() => {
    const pending = latestInterimRef.current.trim();
    if (pending) {
      latestInterimRef.current = "";
      setInterimText("");
      handleFinalPhrase(pending, 90);
    }
  }, [handleFinalPhrase]);

  // Initialize & manage local Whisper Web Worker
  const ensureWhisperWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;

    const worker = new Worker(
      new URL("../workers/whisperWorker.ts", import.meta.url),
      { type: "module" }
    );

    worker.onmessage = (
      event: MessageEvent<{
        type: "loading" | "ready" | "result" | "error";
        isPartial?: boolean;
        progress?: number;
        device?: "webgpu" | "wasm";
        text?: string;
        error?: string;
      }>
    ) => {
      const msg = event.data;
      if (msg.type === "loading") {
        setWhisperProgress(msg.progress ?? 0);
        if (engineRef.current === "whisper-local") {
          setConnectionState("connecting");
        }
      } else if (msg.type === "ready") {
        setWhisperProgress(null);
        setWhisperReady(true);
        whisperReadyRef.current = true;
        setWhisperDevice(msg.device ?? "wasm");
        if (isActiveRef.current && engineRef.current === "whisper-local") {
          setConnectionState("listening");
          setErrorMessage(null);
        }
      } else if (msg.type === "result") {
        if (msg.isPartial) {
          partialJobActiveRef.current = false;
          if (msg.text && msg.text.trim() && isCapturingSpeechRef.current) {
            setInterimText(msg.text.trim());
          }
          return;
        }

        pendingJobsRef.current = Math.max(0, pendingJobsRef.current - 1);
        if (pendingJobsRef.current === 0) {
          setIsProcessingChunk(false);
        }
        setInterimText("");
        if (msg.text && msg.text.trim()) {
          handleFinalPhrase(msg.text, 94);
        }
      } else if (msg.type === "error") {
        if (msg.isPartial) {
          partialJobActiveRef.current = false;
          return;
        }
        pendingJobsRef.current = Math.max(0, pendingJobsRef.current - 1);
        if (pendingJobsRef.current === 0) {
          setIsProcessingChunk(false);
        }
        setErrorMessage(msg.error || "حدث خطأ في نموذج Whisper المحلي.");
      }
    };

    workerRef.current = worker;
    worker.postMessage({
      type: "init",
      languageKey: getLocalModelKey(languageRef.current),
    });
    return worker;
  }, [handleFinalPhrase]);

  const preloadLocalEngine = useCallback(() => {
    ensureWhisperWorker();
  }, [ensureWhisperWorker]);

  useEffect(() => {
    if (workerRef.current) {
      workerRef.current.postMessage({
        type: "init",
        languageKey: getLocalModelKey(language),
      });
    }
  }, [language]);

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  const sendPartialSnapshotToWhisper = useCallback(() => {
    if (!whisperReadyRef.current || partialJobActiveRef.current) return;
    if (speechSamplesCountRef.current < 16000 * 0.65) return;
    if (speechPeakAmpRef.current < 0.02 && !isSpeechAudioRef.current) return;

    const merged = mergeFloat32Chunks(speechChunksRef.current);
    const worker = ensureWhisperWorker();
    const languageKey = getLocalModelKey(languageRef.current);

    partialJobActiveRef.current = true;
    lastPartialSentAtRef.current = Date.now();
    worker.postMessage(
      {
        type: "transcribe",
        id: `partial-${Date.now()}`,
        isPartial: true,
        audio: merged,
        languageKey,
      },
      [merged.buffer]
    );
  }, [ensureWhisperWorker, isSpeechAudioRef]);

  const flushVadBufferToWhisper = useCallback(() => {
    const chunks = speechChunksRef.current;
    const totalSamples = speechSamplesCountRef.current;
    const peakAmp = speechPeakAmpRef.current;
    speechChunksRef.current = [];
    speechSamplesCountRef.current = 0;
    speechPeakAmpRef.current = 0;
    isCapturingSpeechRef.current = false;
    setIsCapturingSpeech(false);

    // Require at least ~320ms of real speech audio (5120 samples at 16kHz)
    if (
      chunks.length === 0 ||
      totalSamples < 5120 ||
      (peakAmp < 0.018 && !isSpeechAudioRef.current)
    ) {
      setInterimText("");
      return;
    }

    const merged = mergeFloat32Chunks(chunks);
    const worker = ensureWhisperWorker();
    const languageKey = getLocalModelKey(languageRef.current);

    pendingJobsRef.current += 1;
    setIsProcessingChunk(true);
    worker.postMessage(
      {
        type: "transcribe",
        id: `${Date.now()}`,
        isPartial: false,
        audio: merged,
        languageKey,
      },
      [merged.buffer]
    );
  }, [ensureWhisperWorker, isSpeechAudioRef]);

  // Receive 16kHz audio frames from MediaPipe Audio pipeline
  const handleAudioSamples16k = useCallback(
    (samples: Float32Array) => {
      if (!isActiveRef.current || engineRef.current !== "whisper-local") return;

      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < samples.length; i++) {
        const abs = Math.abs(samples[i]);
        if (abs > peak) peak = abs;
        sumSq += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sumSq / samples.length);
      const copy = new Float32Array(samples);

      const dynamicThreshold = Math.max(0.015, noiseFloorRef.current * 2.4);
      const now = Date.now();
      const voiceActive =
        rms >= dynamicThreshold ||
        (Boolean(isSpeechAudioRef.current) && rms >= 0.008) ||
        (Boolean(isVisuallySpeakingRef.current) && rms >= 0.01);

      if (!voiceActive && !isCapturingSpeechRef.current) {
        noiseFloorRef.current = noiseFloorRef.current * 0.92 + rms * 0.08;
      }

      if (voiceActive) {
        lastVoiceDetectedAtRef.current = now;
        if (peak > speechPeakAmpRef.current) {
          speechPeakAmpRef.current = peak;
        }
        if (!isCapturingSpeechRef.current) {
          isCapturingSpeechRef.current = true;
          lastPartialSentAtRef.current = now;
          setIsCapturingSpeech(true);
          speechChunksRef.current = [...preRollChunksRef.current];
          speechSamplesCountRef.current = preRollChunksRef.current.reduce(
            (acc, c) => acc + c.length,
            0
          );
        }
        speechChunksRef.current.push(copy);
        speechSamplesCountRef.current += copy.length;

        if (now - lastPartialSentAtRef.current >= 850) {
          sendPartialSnapshotToWhisper();
        }

        if (speechSamplesCountRef.current >= 16000 * 4.5) {
          flushVadBufferToWhisper();
        }
      } else if (isCapturingSpeechRef.current) {
        speechChunksRef.current.push(copy);
        speechSamplesCountRef.current += copy.length;

        if (now - lastVoiceDetectedAtRef.current >= 400) {
          flushVadBufferToWhisper();
        }
      } else {
        preRollChunksRef.current.push(copy);
        if (preRollChunksRef.current.length > 2) {
          preRollChunksRef.current.shift();
        }
      }
    },
    [
      flushVadBufferToWhisper,
      isSpeechAudioRef,
      isVisuallySpeakingRef,
      sendPartialSnapshotToWhisper,
    ]
  );

  const stopCurrentWebSpeech = useCallback(() => {
    if (recognitionCleanupRef.current) {
      recognitionCleanupRef.current();
      recognitionCleanupRef.current = null;
    }
    recognitionPrestartedRef.current = false;
    recognitionLangRef.current = "";
  }, []);

  const launchWebSpeechInstance = useCallback(
    (targetLang: string, fromUserGesture: boolean): boolean => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) return false;

      stopCurrentWebSpeech();

      let disposed = false;
      let restartTimer: number | null = null;
      let abortedCount = 0;
      let receivedAnyResult = false;
      fatalErrorRef.current = false;
      setConnectionState("connecting");
      setErrorMessage(null);

      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;
      recognition.lang = targetLang;
      recognitionRef.current = recognition;
      recognitionLangRef.current = targetLang;
      recognitionPrestartedRef.current = fromUserGesture;

      const watchdogTimer = window.setInterval(() => {
        if (disposed || receivedAnyResult) return;
        const recentlySpoke =
          (lastLipActiveAtRef.current > 0 &&
            Date.now() - lastLipActiveAtRef.current < 2600) ||
          (lastSpeechAudioAtRef.current > 0 &&
            Date.now() - lastSpeechAudioAtRef.current < 2600);
        if (recentlySpoke && abortedCount >= 1) {
          fatalErrorRef.current = true;
          onAutoSwitchEngine?.(
            "whisper-local",
            "هذه النافذة تمنع خدمة المتصفح الفورية — تم التحويل تلقائياً إلى Whisper المحلي."
          );
        }
      }, 2500);

      recognition.onstart = () => {
        if (!disposed) {
          setConnectionState("listening");
          setErrorMessage(null);
        }
      };

      recognition.onspeechstart = () => {
        if (!disposed) {
          setConnectionState("listening");
          setErrorMessage(null);
        }
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (disposed) return;
        receivedAnyResult = true;
        abortedCount = 0;
        setConnectionState("listening");
        setErrorMessage(null);

        let liveInterim = "";

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          let bestText = res[0]?.transcript ?? "";
          let bestConf = res[0]?.confidence ?? 0.92;
          for (let k = 1; k < res.length; k++) {
            const alt = res[k];
            if (alt?.transcript && (alt.confidence ?? 0) > bestConf) {
              bestText = alt.transcript;
              bestConf = alt.confidence ?? bestConf;
            }
          }

          if (res.isFinal) {
            latestInterimRef.current = "";
            handleFinalPhrase(
              bestText,
              Math.max(60, Math.min(99, Math.round(bestConf * 100) || 93))
            );
          } else {
            liveInterim += bestText;
          }
        }

        latestInterimRef.current = liveInterim;
        setInterimText(liveInterim);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (disposed) return;
        if (event.error === "no-speech") return;

        if (event.error === "audio-capture") {
          onAudioCaptureConflict?.();
          if (restartTimer !== null) window.clearTimeout(restartTimer);
          restartTimer = window.setTimeout(() => {
            if (
              !disposed &&
              isActiveRef.current &&
              !fatalErrorRef.current &&
              engineRef.current === "web-speech"
            ) {
              try {
                recognition.start();
              } catch {
                // Ignore restart error
              }
            }
          }, 260);
          return;
        }

        if (event.error === "aborted") {
          abortedCount += 1;
          if (abortedCount >= 2) {
            fatalErrorRef.current = true;
            onAutoSwitchEngine?.(
              "whisper-local",
              "النافذة المدمجة تقيد الاستماع المباشر للمتصفح — تم التبديل إلى Whisper المحلي المجاني."
            );
          }
          return;
        }

        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed" ||
          event.error === "network"
        ) {
          fatalErrorRef.current = true;
          onAutoSwitchEngine?.(
            "whisper-local",
            "تم التحويل إلى Whisper المحلي المجاني لعدم إتاحة خدمة المتصفح في هذه النافذة."
          );
          return;
        }
      };

      recognition.onend = () => {
        if (disposed) return;
        flushPendingInterim();
        if (
          isActiveRef.current &&
          !fatalErrorRef.current &&
          engineRef.current === "web-speech"
        ) {
          restartTimer = window.setTimeout(() => {
            if (
              !disposed &&
              isActiveRef.current &&
              !fatalErrorRef.current &&
              engineRef.current === "web-speech"
            ) {
              try {
                recognition.start();
              } catch {
                // Ignore
              }
            }
          }, 120);
        }
      };

      recognitionCleanupRef.current = () => {
        disposed = true;
        window.clearInterval(watchdogTimer);
        if (restartTimer !== null) window.clearTimeout(restartTimer);
        try {
          recognition.stop();
        } catch {
          // Ignore
        }
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
      };

      try {
        recognition.start();
        return true;
      } catch {
        stopCurrentWebSpeech();
        return false;
      }
    },
    [
      flushPendingInterim,
      handleFinalPhrase,
      lastLipActiveAtRef,
      lastSpeechAudioAtRef,
      onAudioCaptureConflict,
      onAutoSwitchEngine,
      stopCurrentWebSpeech,
    ]
  );

  // Must be called synchronously inside user click gesture before async getUserMedia
  const prepareSpeechOnUserGesture = useCallback(() => {
    if (engineRef.current !== "web-speech") return;
    if (!getSpeechRecognitionCtor()) return;
    launchWebSpeechInstance(languageRef.current, true);
  }, [launchWebSpeechInstance]);

  useEffect(() => {
    if (!isActive) {
      flushPendingInterim();
      if (isCapturingSpeechRef.current) {
        flushVadBufferToWhisper();
      }
      stopCurrentWebSpeech();
      setIsCapturingSpeech(false);
      setConnectionState("idle");
      setErrorMessage(null);
      fatalErrorRef.current = false;
      return;
    }

    if (engine === "whisper-local") {
      stopCurrentWebSpeech();
      setErrorMessage(null);
      ensureWhisperWorker();
      setConnectionState(whisperReadyRef.current ? "listening" : "connecting");
      return;
    }

    // Engine: Browser Web Speech API (instant word-by-word)
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onAutoSwitchEngine?.(
        "whisper-local",
        "المتصفح الحالي لا يدعم محرك الكلام الفوري، تم التحويل إلى Whisper المحلي المجاني."
      );
      return;
    }

    // If synchronously prestarted inside click handler for the same language, keep it alive
    if (
      recognitionRef.current &&
      recognitionPrestartedRef.current &&
      recognitionLangRef.current === language &&
      !fatalErrorRef.current
    ) {
      recognitionPrestartedRef.current = false;
      return;
    }

    const started = launchWebSpeechInstance(language, false);
    if (!started) {
      onAutoSwitchEngine?.(
        "whisper-local",
        "تم التحويل تلقائياً إلى Whisper المحلي المجاني."
      );
    }

    return () => {
      stopCurrentWebSpeech();
    };
  }, [
    isActive,
    engine,
    language,
    restartToken,
    ensureWhisperWorker,
    flushPendingInterim,
    flushVadBufferToWhisper,
    launchWebSpeechInstance,
    onAutoSwitchEngine,
    stopCurrentWebSpeech,
  ]);

  const clearTranscript = useCallback(() => {
    latestInterimRef.current = "";
    setSegments([]);
    setInterimText("");
    setFilteredNoiseCount(0);
    setFilteredSnippets([]);
    setLastVerificationNote(null);
  }, []);

  const restoreFilteredSnippet = useCallback(
    (snippet: string) => {
      handleFinalPhrase(snippet, 92, true);
      setFilteredSnippets((prev) => prev.filter((item) => item !== snippet));
      setLastVerificationNote(null);
    },
    [handleFinalPhrase]
  );

  const retrySpeech = useCallback(() => {
    fatalErrorRef.current = false;
    setErrorMessage(null);
    stopCurrentWebSpeech();
    setRestartToken((n) => n + 1);
  }, [stopCurrentWebSpeech]);

  const updateSegmentText = useCallback((id: string, nextText: string) => {
    setSegments((prev) =>
      prev.map((seg) => (seg.id === id ? { ...seg, text: nextText } : seg))
    );
  }, []);

  const deleteSegment = useCallback((id: string) => {
    setSegments((prev) => prev.filter((seg) => seg.id !== id));
  }, []);

  return {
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
  };
}
