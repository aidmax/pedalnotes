import { scanErrorMessages, ScanError, type ScanErrorCode } from "@/lib/scan-errors";
import { DEFAULT_SCAN_MODEL } from "@/lib/scan-models";

export const SCAN_TIMEOUT_MS = 30_000;
// The answer is ~30 tokens; the headroom is for reasoning models, whose thinking counts against this cap.
// Bounding it also keeps OpenRouter's up-front cost estimate small for low-balance accounts.
export const SCAN_MAX_TOKENS = 2000;

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

export interface EnvironmentReading {
  temperature: number | null;
  humidity: number | null;
}

const SCAN_PROMPT = [
  "This is a photo of a digital thermo-hygrometer with an LCD.",
  "The large number on the top row is the temperature.",
  "The bottom row shows a clock (HH:MM, for example 14:54) immediately followed by the relative humidity, a number followed by a % sign.",
  "The clock is not a measurement: never use it.",
  "Ignore the smiley face and the ADJ, MAX/MIN and MODE labels.",
  "If the display shows °F, convert the temperature to °C.",
  "Reply with JSON only: temperature_c (number or null) and humidity_percent (number or null).",
  "Use null for anything that is not clearly legible; never guess.",
].join(" ");

export function buildScanRequestBody(model: string, imageDataUrl: string): object {
  return {
    model: model.trim() || DEFAULT_SCAN_MODEL,
    max_tokens: SCAN_MAX_TOKENS,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: SCAN_PROMPT },
          { type: "image_url", image_url: { url: imageDataUrl } },
        ],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "environment_reading",
        strict: true,
        schema: {
          type: "object",
          properties: {
            temperature_c: { type: ["number", "null"] },
            humidity_percent: { type: ["number", "null"] },
          },
          required: ["temperature_c", "humidity_percent"],
          additionalProperties: false,
        },
      },
    },
    provider: { require_parameters: true },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// Accepts a finite number or an entirely numeric string ("19.0"); anything else is unusable.
function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  return null;
}

function validTemperature(value: unknown): number | null {
  const n = toNumber(value);
  if (n === null || n < -40 || n > 60) return null;
  return Math.round(n * 10) / 10;
}

function validHumidity(value: unknown): number | null {
  const n = toNumber(value);
  return n !== null && n >= 0 && n <= 100 ? n : null;
}

export function parseScanResponse(body: unknown): EnvironmentReading {
  const root = asRecord(body);
  const choice = Array.isArray(root?.choices) ? asRecord(root.choices[0]) : null;
  // OpenRouter can report failures inside a 200 body, at the top level or on the choice.
  if (!root || root.error || !choice || choice.error) throw new ScanError("unreadable");

  const content = asRecord(choice.message)?.content;
  const jsonText = typeof content === "string" ? content.match(/\{[\s\S]*\}/)?.[0] : undefined;
  if (!jsonText) throw new ScanError("unreadable");

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new ScanError("unreadable");
  }

  const fields = asRecord(parsed);
  const reading: EnvironmentReading = {
    temperature: validTemperature(fields?.temperature_c),
    humidity: validHumidity(fields?.humidity_percent),
  };
  if (reading.temperature === null && reading.humidity === null) throw new ScanError("unreadable");
  return reading;
}

export function readingMessage({ temperature, humidity }: EnvironmentReading): string {
  if (temperature !== null && humidity !== null) {
    return `Read ${temperature.toFixed(1)} °C, ${humidity} % — check the values`;
  }
  if (temperature !== null) {
    return `Read ${temperature.toFixed(1)} °C. Couldn't read humidity — enter it by hand.`;
  }
  if (humidity !== null) {
    return `Read ${humidity} %. Couldn't read temperature — enter it by hand.`;
  }
  return scanErrorMessages.unreadable;
}

const statusToCode: Record<number, ScanErrorCode> = {
  400: "model-unsupported",
  401: "invalid-key",
  402: "no-credit",
  403: "request-refused", // permissions, guardrail, moderation, or a spent key limit
  404: "model-unavailable",
  408: "timeout",
  429: "rate-limited",
  503: "model-unavailable", // no provider meets the routing requirements (e.g. no image support)
};

function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === "AbortError";
}

// OpenRouter reports failures as { error: { message } }, at the top level or on the first choice.
function errorMessageOf(body: unknown): string | undefined {
  const root = asRecord(body);
  const choice = Array.isArray(root?.choices) ? asRecord(root.choices[0]) : null;
  const error = asRecord(root?.error) ?? asRecord(choice?.error);
  return typeof error?.message === "string" ? error.message : undefined;
}

// Logs enough context to debug a failed scan locally. Never the key, never the image.
function logFailure(detail: string, apiKey: string): void {
  const key = apiKey.trim();
  const withoutKey = key ? detail.split(key).join("[redacted]") : detail;
  console.error("[environment-scan] request failed:", withoutKey.replace(/sk-or-[\w-]+/g, "[redacted]"));
}

export async function scanEnvironment(opts: {
  apiKey: string;
  model: string;
  imageDataUrl: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}): Promise<EnvironmentReading> {
  const { apiKey, model, imageDataUrl, signal, fetchFn = fetch } = opts;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SCAN_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onCallerAbort, { once: true });

  try {
    const response = await fetchFn(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildScanRequestBody(model, imageDataUrl)),
      signal: controller.signal,
    });
    if (!response.ok) {
      const message = errorMessageOf(await response.json().catch(() => undefined));
      logFailure(`HTTP ${response.status}${message ? ` - ${message}` : ""}`, apiKey);
      throw new ScanError(statusToCode[response.status] ?? "provider-error");
    }
    const body: unknown = await response.json();
    const bodyError = errorMessageOf(body);
    if (bodyError) logFailure(`error in response body - ${bodyError}`, apiKey);
    return parseScanResponse(body);
  } catch (err) {
    if (err instanceof ScanError) throw err;
    if (isAbortError(err)) {
      if (!timedOut) throw err; // the caller cancelled: let them ignore it
      logFailure(`no answer within ${SCAN_TIMEOUT_MS} ms`, apiKey);
      throw new ScanError("timeout");
    }
    if (err instanceof SyntaxError) {
      logFailure("response body was not JSON", apiKey);
      throw new ScanError("unreadable");
    }
    logFailure(`request error - ${err instanceof Error ? err.message : String(err)}`, apiKey);
    throw new ScanError("network");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }
}
