import { pipeline, env } from "@huggingface/transformers";

env.allowLocalModels = false;

export type LocalModelKey = "ar" | "en" | "fr";

function getModelConfig(langKey: LocalModelKey): {
  modelId: string;
  isMoonshine: boolean;
  whisperLang?: string;
} {
  if (langKey === "en") {
    return {
      modelId: "onnx-community/moonshine-tiny-ONNX",
      isMoonshine: true,
    };
  }
  if (langKey === "fr") {
    return {
      modelId: "onnx-community/whisper-tiny",
      isMoonshine: false,
      whisperLang: "french",
    };
  }
  return {
    modelId: "onnx-community/moonshine-tiny-ar-ONNX",
    isMoonshine: true,
  };
}

type TranscriberFn = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

const pipelineCache = new Map<string, Promise<TranscriberFn>>();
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

async function getTranscriber(langKey: LocalModelKey): Promise<{
  fn: TranscriberFn;
  isMoonshine: boolean;
  whisperLang?: string;
}> {
  const cfg = getModelConfig(langKey);
  const existing = pipelineCache.get(cfg.modelId);
  if (existing) {
    const fn = await existing;
    return { fn, isMoonshine: cfg.isMoonshine, whisperLang: cfg.whisperLang };
  }

  fileProgressMap.clear();

  const promise = (async () => {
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
      if (
        info.status === "progress" &&
        info.file &&
        typeof info.progress === "number"
      ) {
        fileProgressMap.set(info.file, info.progress);
        let sum = 0;
        for (const v of fileProgressMap.values()) sum += v;
        const avg = Math.min(
          99,
          Math.max(1, Math.round(sum / Math.max(1, fileProgressMap.size)))
        );
        self.postMessage({
          type: "loading",
          progress: avg,
          file: info.file,
        });
      }
    };

    const loadWithDevice = async (device: "webgpu" | "wasm") => {
      const pipe = await pipeline(
        "automatic-speech-recognition",
        cfg.modelId,
        {
          dtype: {
            encoder_model: "q8",
            decoder_model_merged: "q8",
          },
          device,
          progress_callback: progressCallback,
        }
      );
      return pipe as unknown as TranscriberFn;
    };

    // Moonshine tiny runs ultra-fast (~250ms) and reliably on WASM; try WebGPU first when available
    if (hasWebGpu) {
      try {
        const fn = await loadWithDevice("webgpu");
        self.postMessage({ type: "ready", device: "webgpu" });
        return fn;
      } catch {
        // Fallback to WASM below
      }
    }

    const fn = await loadWithDevice("wasm");
    self.postMessage({ type: "ready", device: "wasm" });
    return fn;
  })();

  promise.catch((err) => {
    pipelineCache.delete(cfg.modelId);
    self.postMessage({
      type: "error",
      error:
        err instanceof Error
          ? err.message
          : "تعذر تحميل نموذج التعرف الصوتي السريع",
    });
  });

  pipelineCache.set(cfg.modelId, promise);
  const fn = await promise;
  return { fn, isMoonshine: cfg.isMoonshine, whisperLang: cfg.whisperLang };
}

self.onmessage = async (
  event: MessageEvent<{
    type: "init" | "transcribe";
    id?: string;
    isPartial?: boolean;
    audio?: Float32Array;
    languageKey?: LocalModelKey;
  }>
) => {
  const msg = event.data;
  const langKey: LocalModelKey = msg.languageKey || "ar";

  if (msg.type === "init") {
    try {
      await getTranscriber(langKey);
    } catch {
      // Error already posted
    }
    return;
  }

  if (msg.type === "transcribe" && msg.audio) {
    try {
      const { fn, isMoonshine, whisperLang } = await getTranscriber(langKey);
      const durationSec = Math.max(0.5, msg.audio.length / 16000);

      const options: Record<string, unknown> = isMoonshine
        ? {
            max_new_tokens: Math.max(24, Math.ceil(durationSec * 14)),
            no_repeat_ngram_size: 3,
            repetition_penalty: 1.25,
          }
        : {
            language: whisperLang || "french",
            task: "transcribe",
            return_timestamps: false,
          };

      const result = await fn(msg.audio, options);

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
