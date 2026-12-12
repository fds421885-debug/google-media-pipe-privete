import { useEffect, useRef, useState } from "react";
import { AudioClassifier, FilesetResolver } from "@mediapipe/tasks-audio";
import type { MediaPipeAudioMetrics } from "../types/studio";

interface UseMediaPipeAudioOptions {
  stream: MediaStream | null;
  isActive: boolean;
  audioContextRef?: React.RefObject<AudioContext | null>;
  onAudioSamples16k?: (samples: Float32Array) => void;
}

const INITIAL_WAVEFORM = Array.from({ length: 28 }, () => 4);

const INITIAL_METRICS: MediaPipeAudioMetrics = {
  ready: false,
  volumeLevel: 0,
  waveform: INITIAL_WAVEFORM,
  topCategory: "Silence",
  topCategoryAr: "في انتظار الصوت",
  confidence: 0,
  isSpeechAudio: false,
};

function translateAudioCategory(label: string): { ar: string; isSpeech: boolean } {
  const lower = label.toLowerCase();
  if (
    lower.includes("speech") ||
    lower.includes("narration") ||
    lower.includes("conversation") ||
    lower.includes("monologue")
  ) {
    return { ar: "كلام بشري", isSpeech: true };
  }
  if (lower.includes("whisper")) {
    return { ar: "همس / كلام خافت", isSpeech: true };
  }
  if (lower.includes("sing") || lower.includes("music")) {
    return { ar: "موسيقى / غناء", isSpeech: false };
  }
  if (lower.includes("silence")) {
    return { ar: "هدوء", isSpeech: false };
  }
  return { ar: label, isSpeech: false };
}

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === 16000) {
    return input;
  }
  const ratio = inputSampleRate / 16000;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    result[i] = count > 0 ? sum / count : input[Math.min(start, input.length - 1)];
  }
  return result;
}

export function useMediaPipeAudio({
  stream,
  isActive,
  audioContextRef,
  onAudioSamples16k,
}: UseMediaPipeAudioOptions) {
  const [audioMetrics, setAudioMetrics] =
    useState<MediaPipeAudioMetrics>(INITIAL_METRICS);

  const classifierRef = useRef<AudioClassifier | null>(null);
  const lastSpeechAudioAtRef = useRef<number>(0);
  const isSpeechAudioRef = useRef<boolean>(false);
  const onSamplesRef = useRef(onAudioSamples16k);

  useEffect(() => {
    onSamplesRef.current = onAudioSamples16k;
  }, [onAudioSamples16k]);

  useEffect(() => {
    if (!isActive) {
      lastSpeechAudioAtRef.current = 0;
      isSpeechAudioRef.current = false;
      return;
    }

    let cancelled = false;

    async function initClassifier() {
      if (classifierRef.current) {
        setAudioMetrics((prev) => ({ ...prev, ready: true }));
        return;
      }
      try {
        const audioWasmUrl = new URL("mediapipe-wasm/audio", document.baseURI).href;
        const yamnetUrl = new URL("mediapipe-models/yamnet.tflite", document.baseURI).href;
        const audio = await FilesetResolver.forAudioTasks(audioWasmUrl);
        const classifier = await AudioClassifier.createFromOptions(audio, {
          baseOptions: {
            modelAssetPath: yamnetUrl,
          },
          maxResults: 3,
        });
        if (cancelled) {
          classifier.close();
          return;
        }
        classifierRef.current = classifier;
        setAudioMetrics((prev) => ({ ...prev, ready: true }));
      } catch {
        if (!cancelled) {
          setAudioMetrics((prev) => ({ ...prev, ready: false }));
        }
      }
    }

    initClassifier();
    return () => {
      cancelled = true;
    };
  }, [isActive]);

  useEffect(() => {
    return () => {
      if (classifierRef.current) {
        try {
          classifierRef.current.close();
        } catch {
          // Ignore cleanup errors
        }
        classifierRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isActive || !stream || stream.getAudioTracks().length === 0) {
      setAudioMetrics((prev) => ({
        ...prev,
        volumeLevel: 0,
        waveform: INITIAL_WAVEFORM,
        topCategoryAr: "في انتظار الصوت",
        confidence: 0,
        isSpeechAudio: false,
      }));
      isSpeechAudioRef.current = false;
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    let ownsAudioCtx = false;
    let audioCtx = audioContextRef?.current ?? null;
    if (!audioCtx || audioCtx.state === "closed") {
      try {
        audioCtx = new AudioCtx({ sampleRate: 16000 });
      } catch {
        audioCtx = new AudioCtx();
      }
      ownsAudioCtx = true;
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }

    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.72;

    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    source.connect(analyser);
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    const ringSize = 16000;
    const ringBuffer = new Float32Array(ringSize);
    let ringIndex = 0;
    let lastClassifyTime = 0;

    processor.onaudioprocess = (event) => {
      const inputData = event.inputBuffer.getChannelData(0);
      const resampled = downsampleTo16k(inputData, audioCtx.sampleRate);

      if (onSamplesRef.current) {
        onSamplesRef.current(resampled);
      }

      for (let i = 0; i < resampled.length; i++) {
        ringBuffer[ringIndex] = resampled[i];
        ringIndex = (ringIndex + 1) % ringSize;
      }

      const now = performance.now();
      if (classifierRef.current && now - lastClassifyTime >= 350) {
        lastClassifyTime = now;
        try {
          const ordered = new Float32Array(ringSize);
          ordered.set(ringBuffer.subarray(ringIndex), 0);
          ordered.set(ringBuffer.subarray(0, ringIndex), ringSize - ringIndex);

          const results = classifierRef.current.classify(ordered, 16000);
          const categories = results?.[0]?.classifications?.[0]?.categories ?? [];
          const top = categories[0];

          const speechCandidate = categories.find(
            (c) => translateAudioCategory(c.categoryName || "").isSpeech
          );
          const speechDetected =
            Boolean(speechCandidate) && (speechCandidate?.score ?? 0) >= 0.16;

          isSpeechAudioRef.current = speechDetected;
          if (speechDetected) {
            lastSpeechAudioAtRef.current = Date.now();
          }

          if (top) {
            const label = top.categoryName || "Silence";
            const mapped = translateAudioCategory(label);
            const conf = Math.round((top.score ?? 0) * 100);
            setAudioMetrics((prev) => ({
              ...prev,
              topCategory: label,
              topCategoryAr: mapped.ar,
              confidence: conf,
              isSpeechAudio: speechDetected,
            }));
          }
        } catch {
          // Ignore single classification glitch
        }
      }
    };

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    let rafId = 0;
    let lastWaveUpdate = 0;

    const updateWaveform = () => {
      const now = performance.now();
      if (now - lastWaveUpdate >= 60) {
        lastWaveUpdate = now;
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        const bars: number[] = [];
        for (let i = 0; i < 28; i++) {
          const val = freqData[i % freqData.length] ?? 0;
          sum += val;
          bars.push(Math.max(6, Math.round((val / 255) * 100)));
        }
        const avgVolume = Math.min(100, Math.round((sum / 28 / 255) * 145));
        setAudioMetrics((prev) => ({
          ...prev,
          volumeLevel: avgVolume,
          waveform: bars,
        }));
      }
      rafId = requestAnimationFrame(updateWaveform);
    };

    rafId = requestAnimationFrame(updateWaveform);

    return () => {
      cancelAnimationFrame(rafId);
      try {
        processor.disconnect();
        analyser.disconnect();
        source.disconnect();
        silentGain.disconnect();
        if (ownsAudioCtx) {
          audioCtx.close();
        }
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [isActive, stream, audioContextRef]);

  return { audioMetrics, lastSpeechAudioAtRef, isSpeechAudioRef };
}
