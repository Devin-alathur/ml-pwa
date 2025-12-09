"use client";
import { useEffect, useRef, useState } from "react";
import Tesseract from "tesseract.js";

const TextDetection = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isClient, setIsClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [recognizedText, setRecognizedText] = useState<string>("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);

  useEffect(() => {
    setIsClient(true);
  }, []);

  // Text-to-speech function (commented out for now)
  /*
  const speakText = (text: string) => {
    if (!text.trim()) return;

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.9;
    utterance.pitch = 1;
    utterance.volume = 1;

    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
  };
  */

  // Capture image from video
  const captureImage = async () => {
    if (!videoRef.current || !canvasRef.current) {
      setError("Camera not ready. Please try again.");
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      setError("Unable to access canvas context.");
      return;
    }

    // Check video dimensions
    if (!video.videoWidth || !video.videoHeight) {
      setError("Camera is not ready yet. Please wait a moment and try again.");
      console.error("Video dimensions not ready", video.videoWidth, video.videoHeight);
      return;
    }

    // Set canvas dimensions to match video
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    // Draw video frame to canvas
    ctx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);

    // Convert canvas to image data URL
    const imageData = canvas.toDataURL("image/png");
    setCapturedImage(imageData);

    // Perform OCR directly on the canvas
    await performOCR(canvas);
  };

  // Perform OCR on canvas
  const performOCR = async (canvas: HTMLCanvasElement) => {
    setIsProcessing(true);
    try {
      console.log("Starting OCR on canvas:", canvas.width, "x", canvas.height);
      
      // Get image data from canvas
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Cannot get canvas context");
      }
      
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      console.log("Got image data:", imageData);
      
      // Convert ImageData to a proper image format that Tesseract can read
      const tempCanvas = document.createElement("canvas");
      tempCanvas.width = canvas.width;
      tempCanvas.height = canvas.height;
      const tempCtx = tempCanvas.getContext("2d");
      if (tempCtx) {
        tempCtx.putImageData(imageData, 0, 0);
        
        // Convert to data URL and create image
        const imageUrl = tempCanvas.toDataURL("image/png");
        console.log("Image URL created, length:", imageUrl.length);
        
        // Use Tesseract with the data URL
        const result = await Tesseract.recognize(imageUrl, "eng", {
          logger: (m: any) => {
            console.debug("Tesseract progress:", m.status, m.progress);
          },
        });

        console.log("Tesseract result received");
        
        const detectedText = result.data.text.trim();
        if (detectedText) {
          setRecognizedText(detectedText);
          console.log("Detected text:", detectedText);
          // speakText(detectedText); // TTS disabled for now
        } else {
          setError("No text detected in the image. Please try again.");
        }
      }
      setIsProcessing(false);
    } catch (err) {
      console.error("OCR error:", err);
      setError("Error processing image. Please try again.");
      setIsProcessing(false);
    }
  };

  // Clear and allow new capture
  const clearAndRecapture = () => {
    setRecognizedText("");
    setCapturedImage(null);
    window.speechSynthesis.cancel();
    setIsSpeaking(false);
    setStarted(false);
    setTimeout(() => setStarted(true), 0);
  };

  useEffect(() => {
    if (!isClient || !started) return;
    setVideoReady(false);
    setRecognizedText("");
    setCapturedImage(null);

    const startCamera = async () => {
      try {
        console.log("Requesting camera access...");
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error(
            "Camera API not supported. Please use Safari 11+, Chrome, or a modern browser on a real device. If on iOS, make sure you're using Safari and not a webview or in-app browser."
          );
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
        });
        console.log("Camera access granted, stream obtained:", stream);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          console.log("Video playing started");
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

    const init = async () => {
      await startCamera();
      await waitForVideoReady(videoRef.current);
      // Add a small delay to ensure video is fully ready
      await new Promise((res) => setTimeout(res, 500));
      setVideoReady(true);
      console.log("Text detection camera ready ✅");
    };

    (async () => {
      try {
        setLoading(true);
        await init();
        setLoading(false);
      } catch (err) {
        console.error("Init error:", err);
        setLoading(false);
      }
    })();

    return () => {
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
      window.speechSynthesis.cancel();
      setStarted(false);
    };
  }, [isClient, started]);

  if (error && !started) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-red-500">{error}</p>
        <button
          onClick={() => setError(null)}
          className="px-4 py-2 bg-orange-600 text-white rounded shadow"
        >
          Try Again
        </button>
      </div>
    );
  }

  return (
    <div className="relative flex justify-center items-center min-h-[400px]">
      {!started ? (
        <div className="flex flex-col items-center gap-4">
          <button
            onClick={() => {
              setError(null);
              setStarted(true);
            }}
            disabled={loading}
            className="px-4 py-2 bg-orange-600 text-white rounded shadow"
          >
            {loading ? "Activating..." : "Activate camera text capture"}
          </button>
          <p className="text-sm text-gray-500">Click to allow camera access (required on iOS)</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 w-full">
          {capturedImage ? (
            // Show captured image with results
            <div className="flex flex-col items-center gap-4 w-full">
              <div className="relative w-full flex justify-center items-center">
                <img
                  src={capturedImage}
                  alt="Captured"
                  className="rounded-xl shadow-lg w-full max-w-md border border-gray-300"
                />
              </div>

              {/* Recognized text display */}
              {recognizedText && (
                <div className="bg-gray-50 border border-gray-300 rounded-lg p-4 w-full max-w-md">
                  <h3 className="font-semibold text-gray-700 mb-2">Recognized Text:</h3>
                  <p className="text-gray-800 text-sm whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                    {recognizedText}
                  </p>
                </div>
              )}

              {error && <p className="text-red-500 text-sm">{error}</p>}

              {/* Status indicators */}
              <div className="flex gap-2 text-sm">
                {isProcessing && <span className="text-orange-600 font-medium">🔄 Processing...</span>}
                {isSpeaking && <span className="text-green-600 font-medium">🔊 Speaking...</span>}
              </div>

              {/* Control buttons */}
              <div className="flex gap-2 flex-wrap justify-center">
                {/*
                <button
                  onClick={() => speakText(recognizedText)}
                  disabled={!recognizedText || isSpeaking}
                  className="px-4 py-2 bg-green-600 text-white rounded shadow disabled:opacity-50"
                >
                  {isSpeaking ? "Speaking..." : "Speak Text"}
                </button>
                */}
                <button
                  onClick={clearAndRecapture}
                  className="px-4 py-2 bg-yellow-600 text-white rounded shadow"
                >
                  Capture Again
                </button>
                <button
                  onClick={() => setStarted(false)}
                  className="px-4 py-2 bg-red-600 text-white rounded shadow"
                >
                  Close Camera
                </button>
              </div>
            </div>
          ) : (
            // Show live camera feed with capture button
            <div className="flex flex-col items-center gap-4 w-full">

              <div className="relative w-full flex justify-center items-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  crossOrigin="anonymous"
                  className="rounded-xl shadow-lg w-full max-w-md border border-gray-300"
                  onPlaying={() => {
                    console.log("Video playing event fired");
                    setVideoReady(true);
                  }}
                  style={{ display: videoReady ? 'block' : 'none' }}
                />
                <canvas ref={canvasRef} className="hidden" />
                {(!videoReady || loading) && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 z-20">
                    <svg className="animate-spin h-10 w-10 text-orange-600 mb-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                    </svg>
                    <span className="text-orange-700 font-medium text-lg">Loading camera…</span>
                    <span className="text-gray-500 text-sm mt-2">Please wait</span>
                  </div>
                )}
              </div>

              <p className="text-gray-600 text-sm text-center max-w-md">
                Position the text in the frame and click "Capture Image" to extract and read the text
              </p>


              {/* Show warning if camera is not ready */}
              {!videoReady || !(videoRef.current && videoRef.current.videoWidth && videoRef.current.videoHeight) ? (
                <div className="text-orange-600 text-sm font-medium mb-2">Camera is still initializing…</div>
              ) : null}

              <button
                onClick={captureImage}
                disabled={isProcessing || !videoReady || !(videoRef.current && videoRef.current.videoWidth && videoRef.current.videoHeight)}
                className="px-6 py-3 bg-blue-600 text-white rounded shadow font-semibold disabled:opacity-50"
              >
                {isProcessing ? "Processing..." : "📸 Capture Image"}
              </button>

              <button
                onClick={() => setStarted(false)}
                className="px-4 py-2 bg-red-600 text-white rounded shadow"
              >
                Close Camera
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TextDetection;
