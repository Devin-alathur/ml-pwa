"use client";
import { useEffect, useRef, useState } from "react";
import * as blazeface from "@tensorflow-models/blazeface";
import "@tensorflow/tfjs"; // Import TFJS backend

const Camera = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isClient, setIsClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(false); // Keep modelLoaded state
  const [videoReady, setVideoReady] = useState(false); // Keep videoReady state

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
  if (!isClient || !started) return;
  setModelLoaded(false);
  setVideoReady(false);

  let model: blazeface.BlazeFaceModel | null = null;
  let animationFrameId: number;
  let resizeObserver: ResizeObserver | null = null;
  // Keep a small cache of the last predictions so we can redraw them for a
  // short sticky window when detections briefly disappear (Safari/tab switch
  // can cause a quick drop in predictions). This reduces flicker.
  let lastPredictions: any[] = [];
  let lastPredTimestamp = 0;
  const STICKY_MS = 1200; // milliseconds to keep last prediction visible (increased for stability)
  let consecutiveEmpty = 0; // count consecutive frames with 0 predictions

  const startCamera = async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error("Camera API not supported. Please use Safari 11+, Chrome, or a modern browser on a real device. If on iOS, make sure you're using Safari and not a webview or in-app browser.");
        }
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err: any) {
        console.error("Camera error:", err);
        setError("Unable to access camera: " + (err && err.message ? err.message : err));
      }
    };

    // Wait until the video element has dimensions and is playing or metadata loaded.
    const waitForVideoReady = (video: HTMLVideoElement | null, timeout = 5000) =>
      new Promise<void>((resolve) => {
        if (!video) return resolve();
        if ((video.readyState >= 2 && video.videoWidth) || !document.hidden) {
          // If readyState is sufficient and videoWidth is present, resolve.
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

        // Fallback: resolve after timeout even if events didn't fire
        setTimeout(() => {
          video.removeEventListener("loadedmetadata", onLoaded);
          video.removeEventListener("playing", onPlay);
          resolve();
        }, timeout);
      });

const runFaceDetection = async () => {
  if (!videoRef.current || !canvasRef.current || !model) return;
  // If not ready, set ready to true after video and model are ready (do not wait for detection)

  const ctx = canvasRef.current.getContext("2d");
  if (!ctx) return;

  // Use the video's intrinsic pixel size for the canvas buffer so drawing coords
  // match the model's output (which are in video pixels). Then set the canvas
  // CSS size to match the displayed video size so it overlays correctly.
  const video = videoRef.current;
  const canvas = canvasRef.current;

  const rect = video.getBoundingClientRect();

  // Use devicePixelRatio to create a crisp canvas buffer
  const dpr = window.devicePixelRatio || 1;

  // Create a canvas buffer sized to the displayed size * devicePixelRatio.
  // This ensures drawing coordinates map cleanly to the display on HiDPI screens.
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  // Keep the CSS/display size equal to the element's displayed size
  canvas.style.width = `${Math.round(rect.width)}px`;
  canvas.style.height = `${Math.round(rect.height)}px`;

  // Scale the drawing context so 1 unit = 1 CSS pixel
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Clear previous frame (use full buffer size)
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Debug: draw a faint border and print sizes so we can confirm the canvas is visible
  // and that coordinate spaces match (helpful for Safari troubleshooting).
  ctx.save();
  ctx.strokeStyle = "rgba(255,0,0,0.8)";
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, rect.width, rect.height);
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = "18px Arial";
  ctx.fillText(`video:${video.videoWidth}x${video.videoHeight}`, 10, 24);
  ctx.fillText(`display:${Math.round(rect.width)}x${Math.round(rect.height)}`, 10, 44);
  ctx.restore();

  console.debug("Camera debug:", {
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    displayWidth: rect.width,
    displayHeight: rect.height,
    dpr,
  });
  // cast model to any to avoid typing issues with the bundled types
  // On iOS and most webcams, the video is mirrored (selfie mode), so we need to flip horizontally for detection.
  const predictions = await (model as any).estimateFaces(video, true);
  // Show a warning overlay if no faces detected for a while
  const showNoFaceWarning = consecutiveEmpty > 60; // ~2 seconds at 30fps

  // Log prediction counts for debugging intermittent drops in Safari
  const predCount = (predictions || []).length || 0;
  console.debug("Camera pred counts:", { predCount });

  // Convert predictions into plain JS objects so we can cache them.
  const normalizePreds = (preds: any[]) =>
    (preds || []).map((pred: any) => {
      const tl = Array.isArray(pred.topLeft) ? pred.topLeft : pred.topLeft.arraySync();
      const br = Array.isArray(pred.bottomRight) ? pred.bottomRight : pred.bottomRight.arraySync();
      const lms = pred.landmarks
        ? (Array.isArray(pred.landmarks) ? pred.landmarks : pred.landmarks.arraySync())
        : [];
      return { topLeft: tl, bottomRight: br, landmarks: lms };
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

  // If we see many consecutive empty frames, log a warning so we can detect
  // persistent drops (not just single-frame glitches).
  if (consecutiveEmpty > 30) {
    console.warn("Camera: many consecutive empty predictions", { consecutiveEmpty });
  }

  // draw each prediction
  (predsToDraw || []).forEach((pred: any, i: number) => {
    const topLeft = pred.topLeft;
    const bottomRight = pred.bottomRight;

    // Scale predictions from video pixel space to CSS/display pixel space.
    const scaleX = rect.width / (video.videoWidth || rect.width);
    const scaleY = rect.height / (video.videoHeight || rect.height);

    const [x, y, width, height] = [
      topLeft[0] * scaleX,
      topLeft[1] * scaleY,
      (bottomRight[0] - topLeft[0]) * scaleX,
      (bottomRight[1] - topLeft[1]) * scaleY,
    ];

    ctx.beginPath();
    ctx.strokeStyle = "#00FF00";
    ctx.lineWidth = 3;
    ctx.rect(x, y, width, height);
    ctx.stroke();

  ctx.font = "16px Arial";
  ctx.fillStyle = "#00FF00";
  ctx.fillText(`Face Detected ${i + 1}`, x, y - 10);

    if (pred.landmarks) {
      const landmarks = pred.landmarks;
      landmarks.forEach((lm: any) => {
        const lx = lm[0] * scaleX;
        const ly = lm[1] * scaleY;
        ctx.beginPath();
        ctx.fillStyle = "#FF0000";
        ctx.arc(lx, ly, 3, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  });

  // Draw prediction counts on the canvas for quick visual debugging
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fillRect(8, rect.height - 36, 180, 28);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "14px Arial";
  ctx.fillText(`pred:${predCount} draw:${(predsToDraw||[]).length}`, 12, rect.height - 16);
  if (showNoFaceWarning) {
    ctx.fillStyle = "#FFD600";
    ctx.font = "bold 16px Arial";
    ctx.fillText("No face detected", 100, rect.height - 16);
  }
  ctx.restore();

  // schedule next frame
  animationFrameId = requestAnimationFrame(runFaceDetection);
};

    const init = async () => {
  await startCamera();

  // Wait for video metadata/playing so video.videoWidth/videoHeight are available.
  await waitForVideoReady(videoRef.current);

  // Load model after camera is ready to reduce wasted work.
  model = await blazeface.load();
  setModelLoaded(true);
  console.log("BlazeFace model loaded ✅");

  // Use a ResizeObserver to trigger a redraw when the video element's layout changes
  if (videoRef.current && window.ResizeObserver) {
    resizeObserver = new ResizeObserver(() => {
      // One immediate run to update canvas sizing
      runFaceDetection();
    });
    resizeObserver.observe(videoRef.current);
  }

      // Visibility handling: pause detection when tab hidden, resume when visible.
      const onVisibility = async () => {
        if (document.hidden) {
          if (animationFrameId) cancelAnimationFrame(animationFrameId);
        } else {
          // Wait for the video to be ready and add a short stabilization
          // delay when returning from a background tab to avoid one-frame
          // glitches that manifest as a brief overlay flicker.
          await waitForVideoReady(videoRef.current);
          await new Promise((res) => setTimeout(res, 100));
          runFaceDetection();
        }
      };
      document.addEventListener("visibilitychange", onVisibility);

      // Small stabilization delay before starting detection loop.
      await new Promise((res) => setTimeout(res, 150));

      // Start detection
      runFaceDetection();

      // Cleanup visibility listener on effect cleanup
      const originalCleanup = () => document.removeEventListener("visibilitychange", onVisibility);
      // stash it so we can call on final cleanup below
      (init as any)._cleanupVisibility = originalCleanup;
    };

    // Start initialization only after the user has explicitly started the
    // camera (user gesture required on some mobile browsers like iOS Safari).
    (async () => {
      try {
        setLoading(true);
        await init();
      } finally {
        setLoading(false);
      }
    })();

  return () => {
      // cancel animation frame
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
      // disconnect resize observer
      if (resizeObserver) resizeObserver.disconnect();
      // remove visibility listener cleanup if it was set
      try {
        const cleanup = (init as any)._cleanupVisibility;
        if (cleanup) cleanup();
      } catch (e) {
        /* ignore */
      }
      // Stop camera tracks when the effect is torn down (user stopped or
      // component unmounted) to release the device and satisfy iOS/Android
      // privacy expectations.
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
      // If user pressed Stop, reset started state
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
            className="px-4 py-2 bg-blue-600 text-white rounded shadow"
          >
            {loading ? "Activating..." : "Activate - Face Detection"}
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
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 z-20">
                <svg className="animate-spin h-10 w-10 text-blue-600 mb-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                </svg>
                <span className="text-blue-700 font-medium text-lg">Loading face detection…</span>
                <span className="text-gray-500 text-sm mt-2">This may take a few seconds</span>
              </div>
            )}
          </div>
          <button
            onClick={() => setStarted(false)}
            className="px-4 py-2 bg-red-600 text-white rounded shadow mt-2"
          >
            Stop camera demo
          </button>
        </div>
      )}
    </div>
  );
};

export default Camera;
