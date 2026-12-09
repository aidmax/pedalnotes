import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CameraCapture } from "@/components/ui/camera-capture";
import { useToast } from "@/hooks/use-toast";
import { readingMessage, scanEnvironment, type EnvironmentReading } from "@/lib/environment-scan";
import { ScanError, describeError } from "@/lib/scan-errors";

interface EnvironmentScanProps {
  apiKey: string;
  model: string;
  onReading: (reading: EnvironmentReading) => void;
}

type Phase = "idle" | "camera" | "reading";

// "Scan thermometer" button: idle -> camera -> reading -> idle. Reports a validated reading;
// failures and cancellations never touch the form.
export function EnvironmentScan({ apiKey, model, onReading }: EnvironmentScanProps) {
  const { toast } = useToast();
  const [phase, setPhase] = useState<Phase>("idle");
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const onReadingRef = useRef(onReading);
  onReadingRef.current = onReading;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  // The one place every scan failure is reported: a toast for the user and a console line for
  // debugging (error code plus its safe detail; never the key, the image or the raw answer).
  function showError(err: unknown) {
    const error = err instanceof ScanError ? err : new ScanError("provider-error", describeError(err));
    console.error("[environment-scan]", error.detail ? `${error.code}: ${error.detail}` : error.code);
    toast({ title: "Scan failed", description: error.message, variant: "destructive" });
  }

  function start() {
    if (phase !== "idle") return;
    if (!navigator.onLine) {
      showError(new ScanError("offline"));
      return;
    }
    setPhase("camera");
  }

  async function handleCapture(imageDataUrl: string) {
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase("reading");
    try {
      const reading = await scanEnvironment({ apiKey, model, imageDataUrl, signal: controller.signal });
      if (controller.signal.aborted || !mountedRef.current) return;
      onReadingRef.current(reading);
      toast({ title: "Environment scanned", description: readingMessage(reading) });
    } catch (err) {
      // Cancelled or gone: stay silent.
      if (controller.signal.aborted || !mountedRef.current) return;
      showError(err);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (mountedRef.current) setPhase("idle");
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    setPhase("idle");
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={phase !== "idle"} onClick={start}>
          <Camera />
          {phase === "reading" ? "Reading…" : "Scan thermometer"}
        </Button>
        {phase === "reading" && (
          <Button type="button" variant="ghost" size="sm" onClick={cancel}>
            Cancel scan
          </Button>
        )}
      </div>
      {phase === "camera" && (
        <CameraCapture
          onCapture={handleCapture}
          onClose={() => setPhase("idle")}
          onError={(error) => {
            setPhase("idle");
            showError(error);
          }}
        />
      )}
    </>
  );
}
