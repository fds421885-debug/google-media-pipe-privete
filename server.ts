import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const MODEL_SOURCES: Record<string, string> = {
  "face_landmarker.task":
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "yamnet.tflite":
    "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite",
};

const modelCache = new Map<string, Buffer>();

async function startServer() {
  const app = express();

  // Serve MediaPipe WASM runtimes locally with zero API dependency
  app.use(
    "/mediapipe-wasm/vision",
    express.static(path.resolve(__dirname, "node_modules/@mediapipe/tasks-vision/wasm"))
  );
  app.use(
    "/mediapipe-wasm/audio",
    express.static(path.resolve(__dirname, "node_modules/@mediapipe/tasks-audio/wasm"))
  );

  // Cache official Google MediaPipe task models on same origin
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
    res.json({ ok: true, mode: "100-percent-local-free" });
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

  const server = http.createServer(app);
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
