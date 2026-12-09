export type ScanErrorCode =
  | "offline"
  | "camera-unavailable"
  | "camera-denied"
  | "camera-not-found"
  | "camera-busy"
  | "camera-interrupted"
  | "capture-failed"
  | "network"
  | "timeout"
  | "invalid-key"
  | "no-credit"
  | "request-refused"
  | "rate-limited"
  | "model-unavailable"
  | "model-unsupported"
  | "provider-error"
  | "unreadable";

export const scanErrorMessages: Record<ScanErrorCode, string> = {
  offline: "Scanning needs a connection. Enter the values by hand.",
  "camera-unavailable": "The camera isn't available here. Enter the values by hand.",
  "camera-denied":
    "Camera access is blocked. Allow it in your browser's site settings, or enter the values by hand.",
  "camera-not-found": "No camera was found. Enter the values by hand.",
  "camera-busy": "The camera is in use by another app.",
  "camera-interrupted": "The camera was interrupted.",
  "capture-failed": "Couldn't capture the photo, try again.",
  network: "Couldn't reach OpenRouter.",
  timeout: "OpenRouter took too long to answer.",
  "invalid-key": "OpenRouter rejected the key. Check it in Settings.",
  "no-credit": "OpenRouter credit is used up.",
  "request-refused":
    "OpenRouter refused the request. Check the key's credit limit and permissions on OpenRouter.",
  "rate-limited": "Rate-limited, try again in a moment.",
  "model-unavailable": "That model isn't available. Choose another in Settings.",
  "model-unsupported": "This model can't read photos. Choose another in Settings.",
  "provider-error": "The model provider had a problem. Try again or choose another model.",
  unreadable: "Couldn't read the display. Try less glare and fill more of the frame.",
};

export class ScanError extends Error {
  readonly code: ScanErrorCode;
  // Safe diagnostic for the console only (HTTP status, camera error name, why a reading was rejected).
  // Never the API key, the image or the raw model answer; the user-facing `message` never includes it.
  readonly detail?: string;

  constructor(code: ScanErrorCode, detail?: string) {
    super(scanErrorMessages[code]);
    this.name = "ScanError";
    this.code = code;
    this.detail = detail;
  }
}

export function describeError(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}
