import { pipeline, env } from "@huggingface/transformers";

env.allowLocalModels = false;

const MODEL_ID = "onnx-community/whisper-base";

type TranscriberFn = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let transcriberPromise: Promise<TranscriberFn> | null = null;
const fileProgressMap = new Map<string, number>();

const HALLUCINATION_PATTERNS = [
  /^\[.*\]$/,
  /^\(.*\)$/,
  /^[\s.,،؟?!\-_…]+$/,
  /^thank you\.?$/i,
  /^thanks for watching\.?$/i,
  /^subtitles by/i,
  /^اشتركوا في القناة/i,
  /^شكرا للمشاهدة/i,
  /^ترجمة/i,
  /^موسيقى$/i,
];

function isCleanSpeechOutput(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 2) return false;
  return !HALLUCINATION_PATTERNS.some((re) => re.test(trimmed));
}

async function getTranscriber(): Promise<TranscriberFn> {
  if (transcriberPromise) return transcriberPromise;

  transcriberPromise = (async () => {
    const hasWebGpu =
      typeof navigator !== "undefined" && "gpu" in navigator;

    const progressCallback = (info: {
      status?: string;
      file?: string;
      progress?: number;
    }) => {
      if (info.status === "progress_total" && typeof info.progress === "number") {
        self.postMessage({
          type: "loading",
          progress: Math.min(99, Math.max(1, Math.round(info.progress))),
        });
        return;
      }
      if (info.status === "progress" && info.file && typeof info.progress === "number") {
        fileProgressMap.set(info.file, info.progress);
        let sum = 0;
        for (const v of fileProgressMap.values()) sum += v;
        const avg = Math.min(99, Math.max(1, Math.round(sum / Math.max(1, fileProgressMap.size))));
        self.postMessage({
          type: "loading",
          progress: avg,
          file: info.file,
        });
      }
    };

    const loadWithDevice = async (device: "webgpu" | "wasm") => {
      const pipe = await pipeline("automatic-speech-recognition", MODEL_ID, {
        dtype: {
          encoder_model: "q8",
          decoder_model_merged: "q8",
        },
        device,
        progress_callback: progressCallback,
      });
      return pipe as unknown as TranscriberFn;
    };

    try {
      const fn = await loadWithDevice(hasWebGpu ? "webgpu" : "wasm");
      self.postMessage({ type: "ready", device: hasWebGpu ? "webgpu" : "wasm" });
      return fn;
    } catch {
      const fn = await loadWithDevice("wasm");
      self.postMessage({ type: "ready", device: "wasm" });
      return fn;
    }
  })();

  transcriberPromise.catch((err) => {
    transcriberPromise = null;
    self.postMessage({
      type: "error",
      error:
        err instanceof Error
          ? err.message
          : "تعذر تحميل نموذج Whisper المحلي",
    });
  });

  return transcriberPromise;
}

self.onmessage = async (
  event: MessageEvent<{
    type: "init" | "transcribe";
    id?: string;
    isPartial?: boolean;
    audio?: Float32Array;
    language?: string;
  }>
) => {
  const msg = event.data;

  if (msg.type === "init") {
    try {
      await getTranscriber();
    } catch {
      // Error already posted
    }
    return;
  }

  if (msg.type === "transcribe" && msg.audio) {
    try {
      const transcriber = await getTranscriber();
      const result = await transcriber(msg.audio, {
        language: msg.language || "arabic",
        task: "transcribe",
        return_timestamps: false,
      });

      const rawText = Array.isArray(result)
        ? result.map((r) => r.text ?? "").join(" ")
        : result?.text ?? "";

      const cleaned = rawText.trim();
      self.postMessage({
        type: "result",
        id: msg.id,
        isPartial: Boolean(msg.isPartial),
        text: isCleanSpeechOutput(cleaned) ? cleaned : "",
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        id: msg.id,
        isPartial: Boolean(msg.isPartial),
        error:
          err instanceof Error
            ? err.message
            : "تعذر معالجة الصوت محلياً",
      });
    }
  }
};
