import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, Modality, type LiveServerMessage } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() || "";

const ai = GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    })
  : null;

// Live API (BidiGenerateContent) requires apiVersion: "v1beta"
const liveAi = GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    })
  : null;

const MODEL_SOURCES: Record<string, string> = {
  "face_landmarker.task":
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "yamnet.tflite":
    "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite",
};

const modelCache = new Map<string, Buffer>();

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "15mb" }));

  // Serve MediaPipe WASM runtimes from local node_modules for zero-CORS, fast loading
  app.use(
    "/mediapipe-wasm/vision",
    express.static(path.resolve(__dirname, "node_modules/@mediapipe/tasks-vision/wasm"))
  );
  app.use(
    "/mediapipe-wasm/audio",
    express.static(path.resolve(__dirname, "node_modules/@mediapipe/tasks-audio/wasm"))
  );

  // Proxy & cache official Google MediaPipe task models on same origin
  app.get("/api/mediapipe-models/:filename", async (req, res) => {
    const filename = req.params.filename;
    const remoteUrl = MODEL_SOURCES[filename];
    if (!remoteUrl) {
      res.status(404).json({ error: "Unknown MediaPipe model" });
      return;
    }

    try {
      let cached = modelCache.get(filename);
      if (!cached) {
        const upstream = await fetch(remoteUrl);
        if (!upstream.ok) {
          res.status(502).json({ error: `Failed to fetch model (${upstream.status})` });
          return;
        }
        const arrayBuf = await upstream.arrayBuffer();
        cached = Buffer.from(arrayBuf);
        modelCache.set(filename, cached);
      }

      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(cached);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load MediaPipe model";
      res.status(500).json({ error: msg });
    }
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(ai && liveAi),
    });
  });

  // High-reliability speech-to-text endpoint triggered by MediaPipe VAD audio segments
  app.post("/api/transcribe-audio", async (req, res) => {
    if (!ai) {
      res.status(503).json({
        error: "خدمة التحويل الخادمية غير مفعلة (GEMINI_API_KEY غير متوفر).",
      });
      return;
    }

    const { audioBase64, mimeType, language } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      language?: string;
    };

    if (!audioBase64 || !mimeType) {
      res.status(400).json({ error: "Missing audio payload" });
      return;
    }

    try {
      const langDesc =
        language === "ar-EG"
          ? "Egyptian Arabic (العامية المصرية)"
          : language === "ar-SA"
          ? "Saudi Arabic"
          : language === "ar-AE"
          ? "Gulf Arabic"
          : language === "ar-MA"
          ? "Moroccan Arabic"
          : language === "ar"
          ? "Modern Standard Arabic"
          : language === "en-US"
          ? "English"
          : language === "fr-FR"
          ? "French"
          : "the spoken language (Arabic or English)";

      const prompt = `Transcribe ONLY the spoken words in this audio accurately in ${langDesc}. If there is only silence, breathing, or background noise with no clear spoken words, return an empty string. Return ONLY the transcribed text without any quotes, labels, or explanation.`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-transcribe",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: audioBase64,
              },
            },
            { text: prompt },
          ],
        },
      });

      res.json({ text: (response.text ?? "").trim() });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Transcription failed";
      res.status(500).json({ error: message });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    if (pathname === "/ws/transcribe") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on("connection", (clientWs: WebSocket, req: http.IncomingMessage) => {
    if (!liveAi) {
      clientWs.send(
        JSON.stringify({
          error: "Gemini API key is not configured on the server.",
        })
      );
      clientWs.close();
      return;
    }

    const url = new URL(req.url || "/", "http://localhost");
    const langParam = url.searchParams.get("lang") || "";
    // Empty array enables automatic detection across Arabic dialects & English
    const languageCodes =
      langParam && langParam.startsWith("en")
        ? ["en-US"]
        : langParam && langParam.startsWith("fr")
        ? ["fr-FR"]
        : [];

    let isClosed = false;

    const sessionPromise = liveAi.live.connect({
      model: "gemini-3.5-transcribe-live",
      config: {
        responseModalities: [Modality.TEXT],
        inputAudioTranscription: {
          languageCodes,
        },
      },
      callbacks: {
        onopen: () => {
          if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ ready: true }));
          }
        },
        onmessage: (message: LiveServerMessage) => {
          if (isClosed || clientWs.readyState !== WebSocket.OPEN) return;
          const content = message.serverContent;
          if (content?.interimInputTranscription?.text) {
            clientWs.send(
              JSON.stringify({
                interimTranscript: content.interimInputTranscription.text,
              })
            );
          }
          if (content?.inputTranscription?.text) {
            clientWs.send(
              JSON.stringify({
                transcript: content.inputTranscription.text,
              })
            );
          }
        },
        onerror: (err: unknown) => {
          const message =
            err instanceof Error ? err.message : "Live transcription error";
          if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ error: message }));
          }
        },
        onclose: () => {
          if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ closed: true }));
          }
        },
      },
    });

    sessionPromise.catch((err: unknown) => {
      const message =
        err instanceof Error ? err.message : "Failed to start live session";
      if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ error: message }));
        clientWs.close();
      }
    });

    clientWs.on("message", (rawData) => {
      if (isClosed) return;
      try {
        const parsed = JSON.parse(rawData.toString()) as { audio?: string };
        if (parsed.audio) {
          sessionPromise
            .then((session) => {
              if (!isClosed) {
                session.sendRealtimeInput({
                  audio: {
                    data: parsed.audio!,
                    mimeType: "audio/pcm;rate=16000",
                  },
                });
              }
            })
            .catch(() => {
              // Handled in sessionPromise.catch
            });
        }
      } catch {
        // Ignore malformed client message
      }
    });

    clientWs.on("close", () => {
      isClosed = true;
      sessionPromise
        .then((session) => {
          try {
            session.close();
          } catch {
            // Ignore close error
          }
        })
        .catch(() => {});
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
