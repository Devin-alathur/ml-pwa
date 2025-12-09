"use client";
import React, { useEffect, useRef, useState } from "react";
import "@tensorflow/tfjs";
import * as blazeface from "@tensorflow-models/blazeface";
import * as cocoSsd from "@tensorflow-models/coco-ssd";

// SafetyAgent component
// - Runs COCO-SSD (object detection) + BlazeFace (face detection)
// - Draws boxes for people and faces
// - Lets you toggle a "helmet" flag per-person by tapping/clicking the box (useful to simulate PPE detection)
// - Logs PPE violation events (person without helmet) and shows a small event dashboard
// - Can generate a simple report locally; optionally can call an OpenAI endpoint (see comments)

export default function SafetyAgent() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isStarted, setIsStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cocoModel, setCocoModel] = useState<any>(null);
  const [faceModel, setFaceModel] = useState<blazeface.BlazeFaceModel | null>(null);
  const [events, setEvents] = useState<Array<any>>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);

  // Map personIndex -> helmet boolean (demo toggle)
  const [helmetMap, setHelmetMap] = useState<Record<number, boolean>>({});
  const [videoReady, setVideoReady] = useState(false);

  useEffect(() => {
    // load models early
    (async () => {
      try {
        const [coco, blaze] = await Promise.all([cocoSsd.load(), blazeface.load()]);
        setCocoModel(coco);
        setFaceModel(blaze as blazeface.BlazeFaceModel);
        setModelsLoaded(true);
        console.log("Models loaded: coco & blazeface");
      } catch (err) {
        console.error(err);
        setError("Failed to load ML models: " + (err as any).message);
      }
    })();
  }, []);

  // start camera on user action
  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      // show the UI immediately so user sees the camera area while play() resolves
      setIsStarted(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        // attach listeners so we know when the video has real dimensions
        const vid = videoRef.current;
        const onLoaded = () => {
          console.log("SafetyAgent: video loadedmetadata/playing", vid.videoWidth, vid.videoHeight);
          if (vid.videoWidth && vid.videoHeight) setVideoReady(true);
          vid.removeEventListener("loadedmetadata", onLoaded);
          vid.removeEventListener("playing", onLoaded);
        };
        vid.addEventListener("loadedmetadata", onLoaded);
        vid.addEventListener("playing", onLoaded);
        try {
          // try to play the video; if it rejects we'll still show the UI and surface an error
          await videoRef.current.play();
        } catch (playErr) {
          console.warn("video.play() failed:", playErr);
          // don't block UI; user can still see the overlay and we have the stream attached
        }
      }
    } catch (err: any) {
      console.error("camera err", err);
      setError("Unable to access camera: " + err.message);
    }
  };

  // utility to push event
  const pushEvent = (ev: any) => {
    setEvents((prev) => [ev, ...prev].slice(0, 50)); // keep recent 50
  };

  // capture canvas snapshot when event happens
  const captureSnapshot = () => {
    if (!canvasRef.current) return null;
    try {
      return canvasRef.current.toDataURL("image/jpeg", 0.8);
    } catch (e) {
      return null;
    }
  };

  // main detection loop
  useEffect(() => {
    let raf = 0;
    let running = true;

    const loop = async () => {
      if (!running) return;
      // ensure everything is ready before running heavy ML that may create WebGL textures
      if (!isStarted || !videoRef.current || !videoReady || !cocoModel || !faceModel || !canvasRef.current) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        raf = requestAnimationFrame(loop);
        return;
      }

      // match sizes - ensure we have non-zero dimensions
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) {
        // avoid creating 0x0 textures in TFJS / WebGL
        console.warn("SafetyAgent: skipping frame because video has zero dimensions", vw, vh);
        raf = requestAnimationFrame(loop);
        return;
      }
      canvas.width = vw;
      canvas.height = vh;

      // draw video frame on canvas as background (optional)
      ctx.drawImage(video, 0, 0, vw, vh);

      // run object detection
      let objs: any[] = [];
      try {
        objs = await cocoModel.detect(video);
      } catch (e) {
        // ignore detection error this frame
        objs = [];
      }

      // run face detection (optional)
      let faces: any[] = [];
      try {
        faces = await faceModel.estimateFaces(video, false as any);
      } catch (e) {
        faces = [];
      }

      // filter for persons
      const persons = objs.filter((o) => o.class === "person");

      // draw person boxes and faces
      ctx.lineWidth = 3;
      ctx.font = "14px sans-serif";

      // draw persons
      persons.forEach((p, idx) => {
        const [x, y, w, h] = p.bbox; // coco-ssd returns bbox [x,y,width,height]
        const label = `Person #${idx + 1}`;

        // draw box
        ctx.beginPath();
        const hasHelmet = !!helmetMap[idx];
        ctx.strokeStyle = hasHelmet ? "#00FF00" : "#FF3333"; // green if helmet, red if not
        ctx.rect(x, y, w, h);
        ctx.stroke();

        // label + confidence
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(label + ` (${(p.score * 100).toFixed(0)}%)`, x + 6, y + 18);

        // if not helmet -> log event
        if (!hasHelmet) {
          // create an alert (only if not recently logged for this person)
          const now = Date.now();
          // We'll push event once per detection loop frame for demo, but avoid spamming by checking last event time
          const lastEvent = events[0];
          const shouldLog = !lastEvent || (now - new Date(lastEvent.time).getTime()) > 3000;
          if (shouldLog) {
            pushEvent({
              type: "PPE_VIOLATION",
              personIndex: idx,
              time: new Date().toISOString(),
              note: `Person #${idx + 1} detected without helmet (auto).`,
              snapshot: captureSnapshot(),
            });
          }
        }
      });

      // draw faces
      faces.forEach((f, fi) => {
        // topLeft and bottomRight could be tensors — normalize
        const topLeft = Array.isArray(f.topLeft) ? f.topLeft : (f.topLeft as any).arraySync();
        const bottomRight = Array.isArray(f.bottomRight) ? f.bottomRight : (f.bottomRight as any).arraySync();
        const fx = topLeft[0];
        const fy = topLeft[1];
        const fw = bottomRight[0] - topLeft[0];
        const fh = bottomRight[1] - topLeft[1];

        ctx.beginPath();
        ctx.strokeStyle = "#00FFFF";
        ctx.rect(fx, fy, fw, fh);
        ctx.stroke();
        ctx.fillStyle = "#00FFFF";
        ctx.fillText(`Face ${fi + 1}`, fx + 4, fy - 6);
      });

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [isStarted, cocoModel, faceModel, helmetMap]);

  // click on canvas to toggle helmet on nearest person
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (canvasRef.current.width / rect.width);
    const y = (e.clientY - rect.top) * (canvasRef.current.height / rect.height);

    // find person whose bbox contains the point
    // to get current detections we re-run a quick detect on the video frame synchronously
    (async () => {
      if (!cocoModel || !videoRef.current) return;
      try {
        const objs = await cocoModel.detect(videoRef.current);
        const persons = objs.filter((o: { class: string; }) => o.class === "person");
        let foundIdx: number | null = null;
        persons.forEach((p: any, idx: number) => {
          const [px, py, pw, ph] = p.bbox;
          if (x >= px && x <= px + pw && y >= py && y <= py + ph) {
            foundIdx = idx;
          }
        });
        if (foundIdx !== null) {
          setHelmetMap((prev) => ({ ...prev, [foundIdx!]: !prev[foundIdx!] }));
          pushEvent({
            type: "MANUAL_TOGGLE_HELMET",
            personIndex: foundIdx,
            time: new Date().toISOString(),
            note: `Toggled helmet for person #${foundIdx + 1}`,
            snapshot: captureSnapshot(),
          });
        }
      } catch (err) {
        console.error(err);
      }
    })();
  };

  // Simple local report generator (fallback) plus optional OpenAI call (server proxy recommended)
  const generateReport = async () => {
    if (events.length === 0) {
      alert("No events to report yet.");
      return;
    }

    const summary = events.slice(0, 10).map((ev, i) => `${i + 1}. [${ev.type}] ${ev.note} at ${ev.time}`).join("\n");

    // If an OPENAI key is provided as NEXT_PUBLIC_OPENAI_KEY (NOT recommended client-side), we can call it — but
    // it's better to proxy this through your backend. For demo, we provide local summary first.
    let reportText = `Safety Report (Demo) - ${new Date().toLocaleString()}\n\n` + summary;

    // You could optionally fetch an LLM if you configure a server-side endpoint, e.g. /api/generate-report
    // Example (server-side):
    // const res = await fetch('/api/generate-report', { method: 'POST', body: JSON.stringify({ events }) });
    // const j = await res.json(); reportText = j.report;

    // For demo we'll copy the text to clipboard and show a modal
    try {
      await navigator.clipboard.writeText(reportText);
      alert("Report generated and copied to clipboard (demo).\nOpen a text editor and paste.");
    } catch (e) {
      alert(reportText);
    }
  };

  return (
    <div className="p-4 max-w-4xl mx-auto">
      <h2 className="text-xl font-semibold mb-3 text-black">AI Safety Agent — viAct-style demo</h2>

      {!isStarted ? (
        <div className="flex items-center gap-4">
          <button onClick={startCamera} className="px-4 py-2 bg-blue-600 text-white rounded">Start Camera</button>
          <button onClick={() => { setHelmetMap({}); setEvents([]); }} className="px-4 py-2 bg-gray-200 rounded">Reset</button>
          <button onClick={generateReport} className="px-4 py-2 bg-green-600 text-white rounded">Generate Report</button>
        </div>
      ) : (
        <div className="flex gap-6">
          <div className="relative">
            <video
              ref={videoRef}
              autoPlay
              className="rounded shadow-md w-[640px] max-w-full"
              playsInline
              muted
              onPlaying={() => {
                console.log("SafetyAgent: video onPlaying", videoRef.current?.videoWidth, videoRef.current?.videoHeight);
                if (videoRef.current && videoRef.current.videoWidth && videoRef.current.videoHeight) setVideoReady(true);
              }}
            />

            <canvas
              ref={canvasRef}
              className="absolute top-0 left-0 w-full h-full cursor-pointer"
              onClick={handleCanvasClick}
            />

            {(!(modelsLoaded && videoReady)) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 z-30">
                <svg className="animate-spin h-10 w-10 text-blue-600 mb-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                </svg>
                <span className="text-blue-700 font-medium text-lg">Loading safety agent…</span>
                <span className="text-gray-500 text-sm mt-2">Waiting for camera and models</span>
              </div>
            )}
          </div>

          <div className="w-80">
            <div className="bg-white rounded shadow p-3 mb-3">
              <h3 className="font-medium">Controls</h3>
              <p className="text-sm mt-2">Click a person box on the video to toggle the helmet flag (simulate PPE detection).</p>
              <p className="text-sm mt-1">Persons without helmet will trigger a PPE Violation event and be logged.</p>
            </div>

            <div className="bg-white rounded shadow p-3 mb-3 max-h-[360px] overflow-auto">
              <h3 className="font-medium">Events</h3>
              {events.length === 0 ? (
                <p className="text-sm text-gray-500 mt-2">No events yet.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {events.map((ev, i) => (
                    <li key={i} className="border rounded p-2">
                      <div className="text-xs text-gray-500">{new Date(ev.time).toLocaleString()}</div>
                      <div className="font-medium">{ev.type}</div>
                      <div className="text-sm">{ev.note}</div>
                      {ev.snapshot && <img src={ev.snapshot} alt="snap" className="mt-2 w-full rounded" />}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bg-white rounded shadow p-3">
              <h3 className="font-medium">Demo Notes</h3>
              <ul className="text-sm list-disc pl-5 mt-2 space-y-1">
                <li>COCO-SSD does not reliably detect helmets by default — for production you will need a custom PPE model trained to detect helmets/vests.</li>
                <li>This demo uses a manual toggle to simulate helmet presence and demonstrates how alerts/logging/reporting integrate.</li>
                <li>To generate richer textual reports using LLMs, proxy events to a secure server endpoint that calls the LLM.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {error && <div className="mt-4 text-red-500">{error}</div>}
    </div>
  );
}
