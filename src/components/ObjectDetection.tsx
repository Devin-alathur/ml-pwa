"use client";
import { useEffect, useRef, useState } from "react";
import * as cocoSsd from "@tensorflow-models/coco-ssd";
import "@tensorflow/tfjs"; // Import TFJS backend

const ObjectDetection = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isClient, setIsClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    if (!isClient || !started) return;
    setModelLoaded(false);
    setVideoReady(false);

    let model: cocoSsd.ObjectDetection | null = null;
    let animationFrameId: number;
    let resizeObserver: ResizeObserver | null = null;
    let lastPredictions: any[] = [];
    let lastPredTimestamp = 0;
    const STICKY_MS = 1200;
    let consecutiveEmpty = 0;

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error("Camera API not supported. Please use Safari 11+, Chrome, or a modern browser on a real device. If on iOS, make sure you're using Safari and not a webview or in-app browser.");
        }
        const stream = await navigator.mediaDevices.getUserMedia({ 
          video: { facingMode: { ideal: "environment" } } 
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err: any) {
        console.error("Camera error:", err);
        setError("Unable to access camera: " + (err && err.message ? err.message : err));
      }
    };

    const waitForVideoReady = (video: HTMLVideoElement | null, timeout = 5000) =>
      new Promise<void>((resolve) => {
        if (!video) return resolve();
        if ((video.readyState >= 2 && video.videoWidth) || !document.hidden) {
          if (video.videoWidth) return resolve();
        }

        const onLoaded = () => {
          video.removeEventListener("loadedmetadata", onLoaded);
          video.removeEventListener("playing", onPlay);
          resolve();
        };

        const onPlay = () => {
          video.removeEventListener("loadedmetadata", onLoaded);
          video.removeEventListener("playing", onPlay);
          resolve();
        };

        video.addEventListener("loadedmetadata", onLoaded);
        video.addEventListener("playing", onPlay);

        setTimeout(() => {
          video.removeEventListener("loadedmetadata", onLoaded);
          video.removeEventListener("playing", onPlay);
          resolve();
        }, timeout);
      });

    const runObjectDetection = async () => {
      if (!videoRef.current || !canvasRef.current || !model) return;

      const ctx = canvasRef.current.getContext("2d");
      if (!ctx) return;

      const video = videoRef.current;
      const canvas = canvasRef.current;
      const rect = video.getBoundingClientRect();

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${Math.round(rect.width)}px`;
      canvas.style.height = `${Math.round(rect.height)}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Debug border
      ctx.save();
      ctx.strokeStyle = "rgba(255,0,0,0.8)";
      ctx.lineWidth = 4;
      ctx.strokeRect(0, 0, rect.width, rect.height);
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.font = "18px Arial";
      ctx.fillText(`video:${video.videoWidth}x${video.videoHeight}`, 10, 24);
      ctx.fillText(`display:${Math.round(rect.width)}x${Math.round(rect.height)}`, 10, 44);
      ctx.restore();

      console.debug("ObjectDetection debug:", {
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        displayWidth: rect.width,
        displayHeight: rect.height,
        dpr,
      });

      const predictions = await (model as any).detect(video);
      const predCount = (predictions || []).length || 0;
      console.debug("ObjectDetection predictions:", { predCount });

      const normalizePreds = (preds: any[]) =>
        (preds || []).map((pred: any) => {
          const bbox = pred.bbox || [0, 0, 0, 0];
          return { bbox, class: pred.class, score: pred.score };
        });

      const normalized = normalizePreds(predictions || []);
      if (normalized.length > 0) {
        lastPredictions = normalized;
        lastPredTimestamp = Date.now();
        consecutiveEmpty = 0;
      } else {
        consecutiveEmpty++;
      }

      const now = Date.now();
      const predsToDraw =
        normalized.length > 0 ? normalized : now - lastPredTimestamp < STICKY_MS ? lastPredictions : [];

      if (consecutiveEmpty > 30) {
        console.warn("ObjectDetection: many consecutive empty predictions", { consecutiveEmpty });
      }

      // Draw each detection
      (predsToDraw || []).forEach((pred: any, i: number) => {
        const bbox = pred.bbox;
        const [x, y, width, height] = bbox;

        // Scale to display size
        const scaleX = rect.width / (video.videoWidth || rect.width);
        const scaleY = rect.height / (video.videoHeight || rect.height);

        const scaledX = x * scaleX;
        const scaledY = y * scaleY;
        const scaledWidth = width * scaleX;
        const scaledHeight = height * scaleY;

        ctx.beginPath();
        ctx.strokeStyle = "#00FF00";
        ctx.lineWidth = 3;
        ctx.rect(scaledX, scaledY, scaledWidth, scaledHeight);
        ctx.stroke();

        ctx.font = "16px Arial";
        ctx.fillStyle = "#00FF00";
        ctx.fillText(`${pred.class} (${i + 1})`, scaledX, scaledY - 10);

        // Show confidence score
        ctx.font = "14px Arial";
        ctx.fillStyle = "#FFFF00";
        ctx.fillText(`${(pred.score * 100).toFixed(1)}%`, scaledX, scaledY + scaledHeight + 15);
      });

      // Draw stats
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(8, rect.height - 36, 220, 28);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "14px Arial";
      ctx.fillText(`detected:${predCount} draw:${(predsToDraw||[]).length}`, 12, rect.height - 16);
      ctx.restore();

      animationFrameId = requestAnimationFrame(runObjectDetection);
    };

    const init = async () => {
      await startCamera();
      await waitForVideoReady(videoRef.current);

      model = await cocoSsd.load();
      setModelLoaded(true);
      console.log("COCO-SSD model loaded ✅");

      if (videoRef.current && window.ResizeObserver) {
        resizeObserver = new ResizeObserver(() => {
          runObjectDetection();
        });
        resizeObserver.observe(videoRef.current);
      }

      const onVisibility = async () => {
        if (document.hidden) {
          if (animationFrameId) cancelAnimationFrame(animationFrameId);
        } else {
          await waitForVideoReady(videoRef.current);
          await new Promise((res) => setTimeout(res, 100));
          runObjectDetection();
        }
      };
      document.addEventListener("visibilitychange", onVisibility);

      await new Promise((res) => setTimeout(res, 150));
      runObjectDetection();

      const originalCleanup = () => document.removeEventListener("visibilitychange", onVisibility);
      (init as any)._cleanupVisibility = originalCleanup;
    };

    (async () => {
      try {
        setLoading(true);
        await init();
      } finally {
        setLoading(false);
      }
    })();

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
      if (resizeObserver) resizeObserver.disconnect();
      try {
        const cleanup = (init as any)._cleanupVisibility;
        if (cleanup) cleanup();
      } catch (e) {
        /* ignore */
      }
      try {
        const vid = videoRef.current;
        if (vid) {
          const stream = vid.srcObject as MediaStream | null;
          if (stream) {
            stream.getTracks().forEach((t) => t.stop());
          }
          vid.srcObject = null;
        }
      } catch (e) {
        /* ignore */
      }
      setStarted(false);
    };
  }, [isClient, started]);

  if (error) {
    return <p className="text-red-500 text-center">{error}</p>;
  }

  return (
    <div className="relative flex justify-center items-center min-h-[400px]">
      {!started ? (
        <div className="flex flex-col items-center gap-4">
          <button
            onClick={() => setStarted(true)}
            disabled={loading}
            className="px-4 py-2 bg-purple-600 text-white rounded shadow"
          >
            {loading ? "Activating..." : "Activate camera object detection"}
          </button>
          <p className="text-sm text-gray-500">Click to allow camera access (required on iOS)</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 w-full">
          <div className="relative w-full flex justify-center items-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="rounded-xl shadow-lg w-full max-w-md border border-gray-300"
              onPlaying={() => setVideoReady(true)}
            />
            <canvas
              ref={canvasRef}
              className="absolute top-0 left-0 w-full max-w-md rounded-xl z-10 pointer-events-none"
            />
            {(loading || !(modelLoaded && videoReady)) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 z-20">
                <svg className="animate-spin h-10 w-10 text-purple-600 mb-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                </svg>
                <span className="text-purple-700 font-medium text-lg">Loading object detection…</span>
                <span className="text-gray-500 text-sm mt-2">This may take a few seconds</span>
              </div>
            )}
          </div>
          <button
            onClick={() => setStarted(false)}
            className="px-4 py-2 bg-red-600 text-white rounded shadow mt-2"
          >
            Stop object detection
          </button>
        </div>
      )}
    </div>
  );
};

export default ObjectDetection;
