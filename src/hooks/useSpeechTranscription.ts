import { useCallback, useEffect, useRef, useState } from "react";
import type { TranscriptSegment, TranscriptionEngine } from "../types/studio";
import {
  detectVoiceCommand,
  formatSmartTranscript,
} from "../utils/smartTextProcessor";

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

function formatNowTime(): string {
  return new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function floatToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return bytesToBase64(new Uint8Array(int16.buffer));
}

function encodeWav16kBase64(chunks: Float32Array[]): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;

  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(
        offset,
        clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
        true
      );
      offset += 2;
    }
  }

  return bytesToBase64(new Uint8Array(buffer));
}

interface UseSpeechTranscriptionOptions {
  isActive: boolean;
  engine: TranscriptionEngine;
  geminiConfigured: boolean;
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
  geminiConfigured,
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
  const [isProcessingChunk, setIsProcessingChunk] = useState(false);
  const [restartToken, setRestartToken] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const wsReadyRef = useRef<boolean>(false);
  const useVadChunkFallbackRef = useRef<boolean>(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const isActiveRef = useRef(isActive);
  const engineRef = useRef(engine);
  const languageRef = useRef(language);
  const geminiConfiguredRef = useRef(geminiConfigured);
  const requireLipSyncRef = useRef(requireLipSync);
  const smartPunctuationRef = useRef(smartPunctuation);
  const enableVoiceCommandsRef = useRef(enableVoiceCommands);
  const segmentsRef = useRef(segments);
  const latestInterimRef = useRef<string>("");
  const fatalErrorRef = useRef<boolean>(false);

  // MediaPipe VAD audio chunking buffers (used when WebSocket live stream is unavailable)
  const preRollChunksRef = useRef<Float32Array[]>([]);
  const speechChunksRef = useRef<Float32Array[]>([]);
  const speechSamplesCountRef = useRef<number>(0);
  const isCapturingSpeechRef = useRef<boolean>(false);
  const lastVoiceDetectedAtRef = useRef<number>(0);
  const pendingUploadsRef = useRef<number>(0);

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
    geminiConfiguredRef.current = geminiConfigured;
  }, [geminiConfigured]);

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

      if (!bypassFilter && requireLipSyncRef.current && visionReady && !lipVerified) {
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

  const flushVadBuffer = useCallback(() => {
    const chunks = speechChunksRef.current;
    const totalSamples = speechSamplesCountRef.current;
    speechChunksRef.current = [];
    speechSamplesCountRef.current = 0;
    isCapturingSpeechRef.current = false;

    // Require at least ~320ms of audio (5120 samples at 16kHz)
    if (chunks.length === 0 || totalSamples < 5120 || !geminiConfiguredRef.current) {
      return;
    }

    const wavBase64 = encodeWav16kBase64(chunks);
    pendingUploadsRef.current += 1;
    setIsProcessingChunk(true);

    fetch("/api/transcribe-audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audioBase64: wavBase64,
        mimeType: "audio/wav",
        language: languageRef.current,
      }),
    })
      .then((res) => res.json())
      .then((data: { text?: string; error?: string }) => {
        if (data.text && data.text.trim()) {
          handleFinalPhrase(data.text, 95);
        } else if (data.error) {
          setErrorMessage(data.error);
        }
      })
      .catch(() => {
        // Ignore transient network hiccups
      })
      .finally(() => {
        pendingUploadsRef.current = Math.max(0, pendingUploadsRef.current - 1);
        if (pendingUploadsRef.current === 0) {
          setIsProcessingChunk(false);
        }
      });
  }, [handleFinalPhrase]);

  // Receive 16kHz audio frames from MediaPipe Audio pipeline
  const handleAudioSamples16k = useCallback(
    (samples: Float32Array) => {
      if (!isActiveRef.current || engineRef.current !== "smart-auto") return;

      // Primary path: Gemini Live WebSocket streaming
      if (
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN &&
        wsReadyRef.current &&
        !useVadChunkFallbackRef.current
      ) {
        wsRef.current.send(JSON.stringify({ audio: floatToInt16Base64(samples) }));
        return;
      }

      // Automatic Backup path: MediaPipe Voice-Activity-Driven WAV Transcription
      if (!useVadChunkFallbackRef.current) return;

      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) {
        sumSq += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sumSq / samples.length);
      const copy = new Float32Array(samples);

      const now = Date.now();
      const voiceActive =
        rms >= 0.012 ||
        Boolean(isSpeechAudioRef.current) ||
        (Boolean(isVisuallySpeakingRef.current) && rms >= 0.006);

      if (voiceActive) {
        lastVoiceDetectedAtRef.current = now;
        if (!isCapturingSpeechRef.current) {
          isCapturingSpeechRef.current = true;
          // Prepend pre-roll so the first syllable isn't clipped
          speechChunksRef.current = [...preRollChunksRef.current];
          speechSamplesCountRef.current = preRollChunksRef.current.reduce(
            (acc, c) => acc + c.length,
            0
          );
        }
        speechChunksRef.current.push(copy);
        speechSamplesCountRef.current += copy.length;

        // Flush max 5.5s segments for continuous responsiveness
        if (speechSamplesCountRef.current >= 16000 * 5.5) {
          flushVadBuffer();
        }
      } else if (isCapturingSpeechRef.current) {
        speechChunksRef.current.push(copy);
        speechSamplesCountRef.current += copy.length;

        if (now - lastVoiceDetectedAtRef.current >= 700) {
          flushVadBuffer();
        }
      } else {
        preRollChunksRef.current.push(copy);
        if (preRollChunksRef.current.length > 2) {
          preRollChunksRef.current.shift();
        }
      }
    },
    [flushVadBuffer, isSpeechAudioRef, isVisuallySpeakingRef]
  );

  const flushPendingInterim = useCallback(() => {
    const pending = latestInterimRef.current.trim();
    if (pending) {
      latestInterimRef.current = "";
      setInterimText("");
      handleFinalPhrase(pending, 88);
    }
  }, [handleFinalPhrase]);

  useEffect(() => {
    if (!isActive) {
      flushPendingInterim();
      if (isCapturingSpeechRef.current) {
        flushVadBuffer();
      }
      setConnectionState("idle");
      setErrorMessage(null);
      fatalErrorRef.current = false;
      wsReadyRef.current = false;
      useVadChunkFallbackRef.current = false;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }
      return;
    }

    let disposed = false;

    // ENGINE 1: smart-auto (Gemini Live WebSocket + MediaPipe VAD WAV fallback)
    if (engine === "smart-auto") {
      if (!geminiConfigured) {
        if (isWebSpeechSupported() && onAutoSwitchEngine) {
          onAutoSwitchEngine(
            "web-speech",
            "تم التبديل إلى محرك المتصفح المحلي."
          );
        } else {
          setConnectionState("error");
          setErrorMessage("مفتاح الخادم غير مهيأ حالياً.");
        }
        return;
      }

      setConnectionState("connecting");
      setErrorMessage(null);
      wsReadyRef.current = false;
      useVadChunkFallbackRef.current = false;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws/transcribe?lang=${encodeURIComponent(
        language
      )}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      // If WebSocket doesn't confirm ready within 3s, switch smoothly to MediaPipe VAD WAV mode
      const wsTimeout = window.setTimeout(() => {
        if (!disposed && !wsReadyRef.current) {
          useVadChunkFallbackRef.current = true;
          setConnectionState("listening");
        }
      }, 3000);

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(event.data as string) as {
            ready?: boolean;
            interimTranscript?: string;
            transcript?: string;
            error?: string;
          };

          if (payload.ready) {
            window.clearTimeout(wsTimeout);
            wsReadyRef.current = true;
            useVadChunkFallbackRef.current = false;
            setConnectionState("listening");
            setErrorMessage(null);
          }

          if (typeof payload.interimTranscript === "string") {
            latestInterimRef.current = payload.interimTranscript;
            setInterimText(payload.interimTranscript);
          }

          if (typeof payload.transcript === "string" && payload.transcript.trim()) {
            latestInterimRef.current = "";
            setInterimText("");
            handleFinalPhrase(payload.transcript, 96);
          }

          if (payload.error) {
            window.clearTimeout(wsTimeout);
            wsReadyRef.current = false;
            useVadChunkFallbackRef.current = true;
            setConnectionState("listening");
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        if (disposed) return;
        window.clearTimeout(wsTimeout);
        wsReadyRef.current = false;
        useVadChunkFallbackRef.current = true;
        setConnectionState("listening");
      };

      ws.onclose = () => {
        if (disposed) return;
        window.clearTimeout(wsTimeout);
        wsReadyRef.current = false;
        if (isActiveRef.current && engineRef.current === "smart-auto") {
          useVadChunkFallbackRef.current = true;
          setConnectionState("listening");
        }
      };

      return () => {
        disposed = true;
        window.clearTimeout(wsTimeout);
        wsReadyRef.current = false;
        ws.close();
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
      };
    }

    // ENGINE 2: Browser Web Speech API (with automatic recovery if blocked in iframe)
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!Ctor) {
      if (geminiConfigured && onAutoSwitchEngine) {
        onAutoSwitchEngine(
          "smart-auto",
          "المتصفح لا يدعم التعرف المحلي، تم التبديل للتحويل الذكي."
        );
      } else {
        setConnectionState("error");
        setErrorMessage("المتصفح الحالي لا يدعم Web Speech API.");
      }
      return;
    }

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
    recognition.lang = language;
    recognitionRef.current = recognition;

    // Watchdog: if user is visibly speaking on MediaPipe for 5s and Web Speech emits nothing,
    // Web Speech is likely blocked by iframe/permissions -> auto-switch to smart-auto!
    const watchdogTimer = window.setInterval(() => {
      if (disposed || receivedAnyResult) return;
      const recentlySpoke =
        (lastLipActiveAtRef.current > 0 &&
          Date.now() - lastLipActiveAtRef.current < 2500) ||
        (lastSpeechAudioAtRef.current > 0 &&
          Date.now() - lastSpeechAudioAtRef.current < 2500);
      if (recentlySpoke && abortedCount >= 1 && geminiConfigured && onAutoSwitchEngine) {
        onAutoSwitchEngine(
          "smart-auto",
          "تم التحويل تلقائياً للمحرك الذكي لأن المتصفح قيّد الاستماع المباشر في هذه النافذة."
        );
      }
    }, 2500);

    recognition.onstart = () => {
      if (!disposed) {
        setConnectionState("listening");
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
        let bestConf = res[0]?.confidence ?? 0.9;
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
            Math.max(55, Math.min(99, Math.round(bestConf * 100) || 92))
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
      if (event.error === "no-speech") {
        return;
      }
      if (event.error === "aborted") {
        abortedCount += 1;
        if (abortedCount >= 2 && geminiConfigured && onAutoSwitchEngine) {
          fatalErrorRef.current = true;
          onAutoSwitchEngine(
            "smart-auto",
            "تم التحويل تلقائياً للمحرك الذكي لضمان استمرار تحويل الكلام إلى نص."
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
        if (geminiConfigured && onAutoSwitchEngine) {
          onAutoSwitchEngine(
            "smart-auto",
            "تم التحويل تلقائياً للمحرك الذكي لأن المتصفح منع محرك الويب في هذه النافذة."
          );
        } else {
          setConnectionState("error");
          setErrorMessage(
            "تعذر تشغيل محرك المتصفح في هذه النافذة (خطأ: " + event.error + ")."
          );
        }
        return;
      }
      if (event.error === "audio-capture") {
        onAudioCaptureConflict?.();
        return;
      }
    };

    recognition.onend = () => {
      if (disposed) return;
      flushPendingInterim();

      if (isActiveRef.current && !fatalErrorRef.current && engineRef.current === "web-speech") {
        restartTimer = window.setTimeout(() => {
          if (!disposed && isActiveRef.current && !fatalErrorRef.current) {
            try {
              recognition.start();
            } catch {
              // Ignore if already running
            }
          }
        }, 160);
      }
    };

    try {
      recognition.start();
    } catch {
      if (geminiConfigured && onAutoSwitchEngine) {
        onAutoSwitchEngine("smart-auto", "تم التبديل تلقائياً للمحرك الذكي.");
      } else {
        setConnectionState("error");
        setErrorMessage("تعذر تشغيل التعرف الصوتي للمتصفح.");
      }
    }

    return () => {
      disposed = true;
      window.clearInterval(watchdogTimer);
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
      }
      try {
        recognition.stop();
      } catch {
        // Ignore
      }
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
    };
  }, [
    isActive,
    engine,
    geminiConfigured,
    language,
    restartToken,
    handleFinalPhrase,
    flushPendingInterim,
    flushVadBuffer,
    lastLipActiveAtRef,
    lastSpeechAudioAtRef,
    onAutoSwitchEngine,
    onAudioCaptureConflict,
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
      handleFinalPhrase(snippet, 90, true);
      setFilteredSnippets((prev) => prev.filter((item) => item !== snippet));
      setLastVerificationNote(null);
    },
    [handleFinalPhrase]
  );

  const retrySpeech = useCallback(() => {
    fatalErrorRef.current = false;
    setErrorMessage(null);
    setRestartToken((n) => n + 1);
  }, []);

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
    isProcessingChunk,
    handleAudioSamples16k,
    clearTranscript,
    restoreFilteredSnippet,
    retrySpeech,
    updateSegmentText,
    deleteSegment,
  };
}
