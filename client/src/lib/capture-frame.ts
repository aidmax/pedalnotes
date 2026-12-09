import { ScanError, describeError, type ScanErrorCode } from "@/lib/scan-errors";

export const MAX_EDGE = 1280;
export const JPEG_QUALITY = 0.85;

export function scaledSize(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) return { width, height };
  const scale = maxEdge / longEdge;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// Draws the current video frame to an in-memory canvas and returns it as a JPEG data URL.
// Nothing is written to storage; a canvas frame carries no EXIF/GPS data.
export function captureFrame(
  video: HTMLVideoElement,
  createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
): string {
  if (!video.videoWidth || !video.videoHeight) throw new ScanError("capture-failed", "video has no frame yet");

  const { width, height } = scaledSize(video.videoWidth, video.videoHeight, MAX_EDGE);
  const canvas = createCanvas();
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new ScanError("capture-failed", "no 2D context on the canvas");

  let dataUrl: string;
  try {
    context.drawImage(video, 0, 0, width, height);
    dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  } catch (err) {
    throw new ScanError("capture-failed", `canvas error - ${describeError(err)}`);
  }
  // A canvas that cannot be encoded yields "data:," rather than throwing.
  if (!dataUrl.startsWith("data:image/jpeg")) throw new ScanError("capture-failed", "canvas could not encode the frame");
  return dataUrl;
}

const cameraErrorCodes: Record<string, ScanErrorCode> = {
  NotAllowedError: "camera-denied",
  NotFoundError: "camera-not-found",
  NotReadableError: "camera-busy",
};

export function mapCameraError(err: unknown): ScanError {
  const name = err instanceof DOMException ? err.name : undefined;
  return new ScanError((name && cameraErrorCodes[name]) || "camera-unavailable", describeError(err));
}

export async function openCamera(): Promise<MediaStream> {
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices?.getUserMedia) {
    throw new ScanError(
      "camera-unavailable",
      "navigator.mediaDevices is not available (insecure context or unsupported browser)",
    );
  }
  try {
    return await mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (err) {
    throw mapCameraError(err);
  }
}
