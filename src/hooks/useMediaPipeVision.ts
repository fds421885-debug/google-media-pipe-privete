import { useEffect, useRef, useState } from "react";
import {
  DrawingUtils,
  FaceLandmarker,
  FilesetResolver,
} from "@mediapipe/tasks-vision";
import type { MediaPipeVisionMetrics } from "../types/studio";

interface UseMediaPipeVisionOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  isActive: boolean;
  mirrored: boolean;
  showFullMesh: boolean;
}

const INITIAL_METRICS: MediaPipeVisionMetrics = {
  ready: false,
  loading: false,
  error: null,
  faceDetected: false,
  lipAperture: 0,
  isVisuallySpeaking: false,
  lipActivityScore: 0,
  lastSilenceMs: 0,
  fps: 0,
};

export function useMediaPipeVision({
  videoRef,
  canvasRef,
  isActive,
  mirrored,
  showFullMesh,
}: UseMediaPipeVisionOptions) {
  const [metrics, setMetrics] = useState<MediaPipeVisionMetrics>(INITIAL_METRICS);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const mirroredRef = useRef(mirrored);
  const showFullMeshRef = useRef(showFullMesh);

  // Refs for instant cross-hook MediaPipe verification (zero stale closures)
  const isVisionReadyRef = useRef<boolean>(false);
  const isFaceDetectedRef = useRef<boolean>(false);
  const isVisuallySpeakingRef = useRef<boolean>(false);
  const lastLipActiveAtRef = useRef<number>(0);
  const lastLipClosedStartRef = useRef<number>(0);
  const lastPauseDurationMsRef = useRef<number>(0);

  useEffect(() => {
    mirroredRef.current = mirrored;
  }, [mirrored]);

  useEffect(() => {
    showFullMeshRef.current = showFullMesh;
  }, [showFullMesh]);

  useEffect(() => {
    if (!isActive) {
      setMetrics((prev) => ({
        ...prev,
        faceDetected: false,
        lipAperture: 0,
        isVisuallySpeaking: false,
        lipActivityScore: 0,
        lastSilenceMs: 0,
        fps: 0,
      }));
      isFaceDetectedRef.current = false;
      isVisuallySpeakingRef.current = false;
      lastLipActiveAtRef.current = 0;
      lastLipClosedStartRef.current = 0;
      lastPauseDurationMsRef.current = 0;
      return;
    }

    let cancelled = false;

    async function initLandmarker() {
      if (landmarkerRef.current) {
        isVisionReadyRef.current = true;
        setMetrics((prev) => ({ ...prev, ready: true, loading: false, error: null }));
        return;
      }

      setMetrics((prev) => ({ ...prev, loading: true, error: null }));
      const visionWasmUrl = new URL("mediapipe-wasm/vision", document.baseURI).href;
      const faceModelUrl = new URL("mediapipe-models/face_landmarker.task", document.baseURI).href;

      try {
        const vision = await FilesetResolver.forVisionTasks(visionWasmUrl);
        const landmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: faceModelUrl,
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numFaces: 1,
          outputFaceBlendshapes: true,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });

        if (cancelled) {
          landmarker.close();
          return;
        }

        landmarkerRef.current = landmarker;
        isVisionReadyRef.current = true;
        setMetrics((prev) => ({ ...prev, ready: true, loading: false, error: null }));
      } catch (gpuErr) {
        try {
          const vision = await FilesetResolver.forVisionTasks(visionWasmUrl);
          const landmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: faceModelUrl,
              delegate: "CPU",
            },
            runningMode: "VIDEO",
            numFaces: 1,
            outputFaceBlendshapes: true,
          });
          if (cancelled) {
            landmarker.close();
            return;
          }
          landmarkerRef.current = landmarker;
          isVisionReadyRef.current = true;
          setMetrics((prev) => ({ ...prev, ready: true, loading: false, error: null }));
        } catch (err) {
          if (!cancelled) {
            isVisionReadyRef.current = false;
            const msg =
              err instanceof Error
                ? err.message
                : gpuErr instanceof Error
                ? gpuErr.message
                : "تعذر تهيئة MediaPipe FaceLandmarker";
            setMetrics((prev) => ({ ...prev, loading: false, error: msg }));
          }
        }
      }
    }

    initLandmarker();

    return () => {
      cancelled = true;
    };
  }, [isActive]);

  useEffect(() => {
    return () => {
      if (landmarkerRef.current) {
        try {
          landmarkerRef.current.close();
        } catch {
          // Ignore cleanup errors
        }
        landmarkerRef.current = null;
        isVisionReadyRef.current = false;
      }
    };
  }, []);

  useEffect(() => {
    if (!isActive) return;

    let rafId = 0;
    let lastVideoTime = -1;
    let frameCount = 0;
    let lastFpsUpdate = performance.now();
    let lastMetricUiUpdate = 0;
    let currentFps = 0;

    // Sliding lip velocity buffer for distinguishing speech articulation from static pose
    let prevAperture = 0;
    let smoothedMotionEnergy = 0;
    let speakingHoldUntil = 0;

    const renderFrame = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.save();
          if (mirroredRef.current) {
            ctx.translate(canvas.width, 0);
            ctx.scale(-1, 1);
          }

          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

          const landmarker = landmarkerRef.current;
          const now = performance.now();

          if (landmarker && video.currentTime !== lastVideoTime) {
            lastVideoTime = video.currentTime;
            frameCount += 1;

            if (now - lastFpsUpdate >= 1000) {
              currentFps = Math.round((frameCount * 1000) / (now - lastFpsUpdate));
              frameCount = 0;
              lastFpsUpdate = now;
            }

            try {
              const result = landmarker.detectForVideo(video, now);
              const landmarks = result.faceLandmarks?.[0];
              const blendshapes = result.faceBlendshapes?.[0]?.categories;

              let faceDetected = false;
              let aperturePct = 0;
              let speakingNow = false;

              if (landmarks && landmarks.length > 152) {
                faceDetected = true;
                isFaceDetectedRef.current = true;

                const upperLip = landmarks[13];
                const lowerLip = landmarks[14];
                const topFace = landmarks[10];
                const chin = landmarks[152];
                const faceHeight = Math.max(
                  0.05,
                  Math.hypot(chin.x - topFace.x, chin.y - topFace.y)
                );
                const lipGap = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y);
                const geomRatio = Math.min(1, (lipGap / faceHeight) * 6.5);

                const jawOpen =
                  blendshapes?.find((c) => c.categoryName === "jawOpen")?.score ?? 0;
                const mouthFunnel =
                  blendshapes?.find((c) => c.categoryName === "mouthFunnel")?.score ?? 0;
                const mouthPucker =
                  blendshapes?.find((c) => c.categoryName === "mouthPucker")?.score ?? 0;

                const combined = Math.max(
                  jawOpen * 1.25,
                  geomRatio,
                  (mouthFunnel + mouthPucker) * 0.5
                );
                aperturePct = Math.min(100, Math.round(combined * 100));

                // Measure articulation delta between frames (speech = rapid mouth movement)
                const delta = Math.abs(aperturePct - prevAperture);
                prevAperture = aperturePct;
                smoothedMotionEnergy = smoothedMotionEnergy * 0.78 + delta * 0.7;

                const lipArticulating =
                  aperturePct >= 5 || smoothedMotionEnergy >= 1.1;

                if (lipArticulating) {
                  if (lastLipClosedStartRef.current > 0) {
                    const silenceDuration = now - lastLipClosedStartRef.current;
                    if (silenceDuration > 300) {
                      lastPauseDurationMsRef.current = silenceDuration;
                    }
                    lastLipClosedStartRef.current = 0;
                  }
                  speakingHoldUntil = now + 420;
                  lastLipActiveAtRef.current = Date.now();
                } else if (lastLipClosedStartRef.current === 0) {
                  lastLipClosedStartRef.current = now;
                }

                speakingNow = now < speakingHoldUntil;
                isVisuallySpeakingRef.current = speakingNow;

                const drawingUtils = new DrawingUtils(ctx);
                if (showFullMeshRef.current) {
                  drawingUtils.drawConnectors(
                    landmarks,
                    FaceLandmarker.FACE_LANDMARKS_TESSELATION,
                    { color: "rgba(226, 232, 240, 0.24)", lineWidth: 0.7 }
                  );
                  drawingUtils.drawConnectors(
                    landmarks,
                    FaceLandmarker.FACE_LANDMARKS_FACE_OVAL,
                    { color: "rgba(20, 184, 166, 0.55)", lineWidth: 1.4 }
                  );
                } else {
                  drawingUtils.drawConnectors(
                    landmarks,
                    FaceLandmarker.FACE_LANDMARKS_FACE_OVAL,
                    { color: "rgba(226, 232, 240, 0.35)", lineWidth: 1.1 }
                  );
                }

                drawingUtils.drawConnectors(
                  landmarks,
                  FaceLandmarker.FACE_LANDMARKS_LIPS,
                  {
                    color: speakingNow ? "#14B8A6" : "#F8FAFC",
                    lineWidth: speakingNow ? 2.8 : 1.6,
                  }
                );
              } else {
                isFaceDetectedRef.current = false;
                isVisuallySpeakingRef.current = false;
                smoothedMotionEnergy = smoothedMotionEnergy * 0.8;
              }

              if (now - lastMetricUiUpdate >= 90) {
                lastMetricUiUpdate = now;
                const activityScore = Math.min(
                  100,
                  Math.round(Math.max(aperturePct, smoothedMotionEnergy * 9))
                );
                const silenceMs =
                  lastLipClosedStartRef.current > 0
                    ? Math.round(now - lastLipClosedStartRef.current)
                    : 0;
                setMetrics((prev) => ({
                  ...prev,
                  faceDetected,
                  lipAperture: aperturePct,
                  isVisuallySpeaking: speakingNow,
                  lipActivityScore: activityScore,
                  lastSilenceMs: silenceMs,
                  fps: currentFps || prev.fps,
                }));
              }
            } catch {
              // Ignore single-frame detection glitches
            }
          }

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [isActive, videoRef, canvasRef]);

  return {
    visionMetrics: metrics,
    isVisionReadyRef,
    isFaceDetectedRef,
    isVisuallySpeakingRef,
    lastLipActiveAtRef,
    lastPauseDurationMsRef,
  };
}
