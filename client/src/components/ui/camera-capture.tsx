import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { captureFrame, openCamera } from "@/lib/capture-frame";
import { ScanError, describeError } from "@/lib/scan-errors";

interface CameraCaptureProps {
  onCapture: (dataUrl: string) => void;
  onClose: () => void;
  onError: (error: ScanError) => void;
}

// Full-screen in-app viewfinder. The photo only ever exists in memory: a frame is drawn to a
// canvas on shutter press and the camera is released immediately, on every exit path.
export function CameraCapture({ onCapture, onClose, onError }: CameraCaptureProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const finishedRef = useRef(false);
  const callbacksRef = useRef({ onCapture, onClose, onError });
  callbacksRef.current = { onCapture, onClose, onError };
  const [ready, setReady] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  // Runs `action` at most once, after the camera has been released.
  const finish = useCallback(
    (action: () => void) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      stopStream();
      action();
    },
    [stopStream],
  );

  useEffect(() => {
    finishedRef.current = false;
    let cancelled = false;

    const interrupted = (detail: string) =>
      finish(() => callbacksRef.current.onError(new ScanError("camera-interrupted", detail)));
    const onTrackEnded = () => interrupted("camera track ended");
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") interrupted("page was hidden");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(() => callbacksRef.current.onClose());
    };
    document.addEventListener("keydown", onKeyDown);

    openCamera()
      .then((stream) => {
        if (cancelled || finishedRef.current) {
          // The viewfinder went away while the permission prompt was open: release at once.
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        stream.getTracks().forEach((track) => track.addEventListener("ended", onTrackEnded));
        if (videoRef.current) videoRef.current.srcObject = stream;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        finish(() =>
          callbacksRef.current.onError(err instanceof ScanError ? err : new ScanError("camera-unavailable", describeError(err))),
        );
      });

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("keydown", onKeyDown);
      stopStream();
    };
  }, [finish, stopStream]);

  // Modal keyboard behaviour: focus moves into the dialog, Tab stays inside it, and focus returns
  // to whatever had it before when the viewfinder goes away.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled])"));
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const outside = !dialog.contains(active);
      if (event.shiftKey && (active === first || active === dialog || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  function handleShutter() {
    const video = videoRef.current;
    if (!video) return;
    try {
      const dataUrl = captureFrame(video);
      finish(() => callbacksRef.current.onCapture(dataUrl));
    } catch (err) {
      finish(() =>
        callbacksRef.current.onError(err instanceof ScanError ? err : new ScanError("capture-failed", describeError(err))),
      );
    }
  }

  // Portaled to <body>: outside the form (no accidental submits) and outside the collapsible
  // Environment section, so collapsing that section can never hide a running camera.
  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Camera"
      className="fixed inset-0 z-[60] flex flex-col bg-black outline-none"
    >
      <div className="flex justify-end p-4">
        <button
          type="button"
          aria-label="Close camera"
          onClick={() => finish(() => callbacksRef.current.onClose())}
          className="rounded-full bg-white/20 p-3 text-white transition-colors hover:bg-white/30"
        >
          <X className="h-6 w-6" />
        </button>
      </div>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        onPlaying={() => setReady(true)}
        className="min-h-0 w-full flex-1 object-contain"
      />
      <div className="flex justify-center p-6">
        <button
          type="button"
          aria-label="Take photo"
          disabled={!ready}
          onClick={handleShutter}
          className="h-20 w-20 rounded-full border-4 border-white bg-white/80 transition active:scale-95 disabled:opacity-40"
        />
      </div>
    </div>,
    document.body,
  );
}
