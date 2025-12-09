import type { Metadata } from "next";
import Camera from "@/components/Camera";
import ObjectDetection from "@/components/ObjectDetection";
import TextDetection from "@/components/TextDetection";
import SafetyAgent from "@/components/SafetyAgent";

export const metadata: Metadata = {
  title: "ML PWA",
};

export default function Home() {
  return (
    <main className="flex flex-col items-center justify-center min-h-screen p-4 bg-gray-100">
      <h1 className="text-2xl font-bold mb-6 text-black">AI/ML Systems - Demo</h1>
      <div className="w-full max-w-2xl space-y-8">
        <div className="bg-white rounded-lg p-6 shadow-md">
          <h2 className="text-xl font-semibold mb-4 text-black">Face Detection</h2>
          <Camera />
        </div>
        <div className="bg-white rounded-lg p-6 shadow-md">
          <h2 className="text-xl font-semibold mb-4 text-black">Object Detection</h2>
          <ObjectDetection />
        </div>
        <div className="bg-white rounded-lg p-6 shadow-md">
          <h2 className="text-xl font-semibold mb-4 text-black">Text Recognition</h2>
          <TextDetection />
        </div>
        {/* <div className="bg-white rounded-lg p-6 shadow-md">
          <h2 className="text-xl font-semibold mb-4 text-black">ML PWA — SafetyAgent Demo</h2>
          <SafetyAgent />
        </div> */}
        
      </div>
      {/* <p className="mt-4 text-gray-500 text-sm">
        This is a demo app for testing purposes only.
      </p> */}
    </main>
  );
}
