import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  SCAN_MAX_TOKENS,
  SCAN_TIMEOUT_MS,
  parseScanResponse,
  readingMessage,
  scanEnvironment,
} from "@/lib/environment-scan";
import { ScanError, scanErrorMessages, type ScanErrorCode } from "@/lib/scan-errors";
import { DEFAULT_SCAN_MODEL } from "@/lib/scan-models";

const IMAGE = "data:image/jpeg;base64,AAAA";
const ok = (content: string) => ({ choices: [{ message: { content } }] });
const respond = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
const parse = (content: string) => parseScanResponse(ok(content));

function abortAwareFetch() {
  return vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
  ) as unknown as typeof fetch;
}

let consoleError: MockInstance;

beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("buildScanRequestBody via scanEnvironment", () => {
  it("sends one POST to OpenRouter with key, model, image and a JSON-schema response format", async () => {
    const fetchFn = respond(200, ok('{"temperature_c":19.0,"humidity_percent":29}'));
    await scanEnvironment({ apiKey: " sk-or-1 ", model: "openai/gpt-5-nano", imageDataUrl: IMAGE, fetchFn });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-or-1");
    const headerNames = Object.keys(headers).map((h) => h.toLowerCase());
    expect(headerNames).not.toContain("http-referer");
    expect(headerNames).not.toContain("x-title");

    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("openai/gpt-5-nano");
    const parts = body.messages[0].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(parts.find((p) => p.type === "image_url")?.image_url?.url).toBe(IMAGE);
    expect(parts.find((p) => p.type === "text")?.text).toBeTruthy();
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(Object.keys(body.response_format.json_schema.schema.properties).sort()).toEqual([
      "humidity_percent",
      "temperature_c",
    ]);
    expect(body.provider.require_parameters).toBe(true);
  });

  it("prompt tells the model the lower row is a clock beside the humidity", async () => {
    const fetchFn = respond(200, ok('{"temperature_c":19,"humidity_percent":29}'));
    await scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn });
    const body = JSON.parse((fetchFn.mock.calls[0] as [string, RequestInit])[1].body as string);
    const text: string = body.messages[0].content.find((p: { type: string }) => p.type === "text").text;
    expect(text).toContain("clock");
    expect(text).toContain("null");
    expect(text).toContain("°F");
  });

  it("bounds the completion with max_tokens so cost and budget estimates stay small", async () => {
    const fetchFn = respond(200, ok('{"temperature_c":19,"humidity_percent":29}'));
    await scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn });
    const body = JSON.parse((fetchFn.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.max_tokens).toBe(SCAN_MAX_TOKENS);
    expect(SCAN_MAX_TOKENS).toBeGreaterThan(0);
    expect(SCAN_MAX_TOKENS).toBeLessThanOrEqual(4096);
  });

  it("blank model falls back to the default", async () => {
    const fetchFn = respond(200, ok('{"temperature_c":19,"humidity_percent":29}'));
    await scanEnvironment({ apiKey: "k", model: "  ", imageDataUrl: IMAGE, fetchFn });
    const body = JSON.parse((fetchFn.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.model).toBe(DEFAULT_SCAN_MODEL);
  });
});

describe("parseScanResponse", () => {
  it("reads temperature rounded to one decimal and humidity", () => {
    expect(parse('{"temperature_c":19.04,"humidity_percent":29}')).toEqual({ temperature: 19, humidity: 29 });
  });

  it("accepts zero readings", () => {
    expect(parse('{"temperature_c":0,"humidity_percent":0}')).toEqual({ temperature: 0, humidity: 0 });
  });

  it("extracts JSON wrapped in prose or code fences", () => {
    expect(parse('Here you go: {"temperature_c":21.5,"humidity_percent":40} Hope that helps')).toEqual({
      temperature: 21.5,
      humidity: 40,
    });
    expect(parse('```json\n{"temperature_c":21.5,"humidity_percent":40}\n```')).toEqual({
      temperature: 21.5,
      humidity: 40,
    });
  });

  it("accepts entirely numeric strings and rejects strings with units or text, per field", () => {
    expect(parse('{"temperature_c":"19.0","humidity_percent":"29%"}')).toEqual({ temperature: 19, humidity: null });
    expect(parse('{"temperature_c":"abc","humidity_percent":"29"}')).toEqual({ temperature: null, humidity: 29 });
  });

  it("drops out-of-range values", () => {
    expect(parse('{"temperature_c":75,"humidity_percent":29}')).toEqual({ temperature: null, humidity: 29 });
    expect(parse('{"temperature_c":-50,"humidity_percent":29}')).toEqual({ temperature: null, humidity: 29 });
    expect(parse('{"temperature_c":19,"humidity_percent":101}')).toEqual({ temperature: 19, humidity: null });
    expect(parse('{"temperature_c":19,"humidity_percent":-1}')).toEqual({ temperature: 19, humidity: null });
  });

  it("returns the other field when one is null", () => {
    expect(parse('{"temperature_c":null,"humidity_percent":29}')).toEqual({ temperature: null, humidity: 29 });
  });

  it.each([
    ["both null", ok('{"temperature_c":null,"humidity_percent":null}')],
    ["both out of range", ok('{"temperature_c":900,"humidity_percent":900}')],
    ["non-JSON content", ok("I can't see a display")],
    ["empty choices", { choices: [] }],
    ["null content", { choices: [{ message: { content: null } }] }],
    ["top-level error object", { error: { message: "provider failed", code: 502 } }],
    ["error object on the choice", { choices: [{ error: { message: "provider failed" } }] }],
    ["not an object", "nope"],
  ])("throws unreadable for %s", (_label, body) => {
    expect(() => parseScanResponse(body)).toThrowError(
      expect.objectContaining({ name: "ScanError", code: "unreadable" }),
    );
  });
});

describe("scanEnvironment outcomes", () => {
  it("returns the validated reading on success", async () => {
    const fetchFn = respond(200, ok('{"temperature_c":19.0,"humidity_percent":29}'));
    await expect(scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn })).resolves.toEqual({
      temperature: 19,
      humidity: 29,
    });
  });

  it.each<[number, ScanErrorCode]>([
    [401, "invalid-key"],
    [402, "no-credit"],
    [429, "rate-limited"],
    [404, "model-unavailable"],
    [400, "model-unsupported"],
    [408, "timeout"],
    [500, "provider-error"],
    [502, "provider-error"],
    [503, "model-unavailable"], // OpenRouter: no provider meets the routing requirements
    [403, "request-refused"], // OpenRouter: permissions, guardrail, moderation or a spent key limit
  ])("maps HTTP %i to %s", async (status, code) => {
    const fetchFn = respond(status, { error: { message: "nope" } });
    const failure = scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn });
    await expect(failure).rejects.toBeInstanceOf(ScanError);
    await expect(failure).rejects.toMatchObject({ code, message: scanErrorMessages[code] });
  });

  it("treats an error reported inside an HTTP 200 body as unreadable", async () => {
    const fetchFn = respond(200, { error: { message: "provider failed", code: 502 } });
    await expect(scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn })).rejects.toMatchObject({
      code: "unreadable",
    });
  });

  it("maps a fetch TypeError to network", async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn })).rejects.toMatchObject({
      code: "network",
    });
  });

  it("aborts after SCAN_TIMEOUT_MS with code timeout", async () => {
    vi.useFakeTimers();
    const promise = scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn: abortAwareFetch() });
    const assertion = expect(promise).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    await assertion;
  });

  it("a caller abort rejects with AbortError and is not a ScanError", async () => {
    const controller = new AbortController();
    const promise = scanEnvironment({
      apiKey: "k",
      model: "m",
      imageDataUrl: IMAGE,
      signal: controller.signal,
      fetchFn: abortAwareFetch(),
    });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    await expect(promise).rejects.not.toBeInstanceOf(ScanError);
  });

  it("error messages never contain the API key", async () => {
    const fetchFn = respond(401, { error: { message: "bad key sk-or-secret" } });
    const error = await scanEnvironment({
      apiKey: "sk-or-secret",
      model: "m",
      imageDataUrl: IMAGE,
      fetchFn,
    }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ScanError);
    expect((error as Error).message).not.toContain("sk-or-secret");
  });
});

describe("failure detail", () => {
  it("carries the HTTP status and OpenRouter's message with the key redacted, apart from the user message", async () => {
    const fetchFn = respond(401, { error: { message: "bad key sk-or-secret" } });

    const error = (await scanEnvironment({
      apiKey: "sk-or-secret",
      model: "m",
      imageDataUrl: IMAGE,
      fetchFn,
    }).catch((e: unknown) => e)) as ScanError;

    expect(error).toBeInstanceOf(ScanError);
    expect(error.detail).toContain("401");
    expect(error.detail).toContain("bad key");
    expect(error.detail).toContain("[redacted]");
    expect(error.detail).not.toContain("sk-or-secret");
    expect(error.message).toBe(scanErrorMessages["invalid-key"]);
  });

  it("redacts key-shaped strings even when they are not the configured key", async () => {
    const fetchFn = respond(400, { error: { message: "token sk-or-v1-abc123 is invalid" } });

    const error = (await scanEnvironment({ apiKey: "another-key", model: "m", imageDataUrl: IMAGE, fetchFn }).catch(
      (e: unknown) => e,
    )) as ScanError;

    expect(error.detail).toContain("is invalid");
    expect(error.detail).not.toContain("sk-or-v1-abc123");
  });

  it("carries an error reported inside an HTTP 200 body", async () => {
    const fetchFn = respond(200, { error: { message: "upstream failed" } });

    await expect(scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn })).rejects.toMatchObject({
      code: "unreadable",
      detail: expect.stringContaining("upstream failed"),
    });
  });

  it("carries a network failure's message", async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn })).rejects.toMatchObject({
      code: "network",
      detail: expect.stringContaining("Failed to fetch"),
    });
  });

  it("carries the timeout", async () => {
    vi.useFakeTimers();
    const promise = scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn: abortAwareFetch() });
    const assertion = expect(promise).rejects.toMatchObject({
      code: "timeout",
      detail: expect.stringContaining(String(SCAN_TIMEOUT_MS)),
    });
    await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    await assertion;
  });

  it("carries a response body that is not JSON", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("<html>oops</html>", { status: 200 }));

    await expect(scanEnvironment({ apiKey: "k", model: "m", imageDataUrl: IMAGE, fetchFn })).rejects.toMatchObject({
      code: "unreadable",
      detail: expect.stringContaining("not JSON"),
    });
  });

  it("never logs to the console itself: the component logs each failure once", async () => {
    await scanEnvironment({
      apiKey: "k",
      model: "m",
      imageDataUrl: IMAGE,
      fetchFn: respond(401, { error: { message: "x" } }),
    }).catch(() => {});
    await scanEnvironment({
      apiKey: "k",
      model: "m",
      imageDataUrl: IMAGE,
      fetchFn: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    }).catch(() => {});

    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe("parseScanResponse detail", () => {
  const reasonFor = (body: unknown): string => {
    try {
      parseScanResponse(body);
    } catch (error) {
      return (error as ScanError).detail ?? "";
    }
    return "NO ERROR THROWN";
  };

  it.each<[string, unknown, string[]]>([
    ["unusable values", ok('{"temperature_c":75,"humidity_percent":null}'), ["temperature=75", "humidity=null"]],
    ["missing values", ok("{}"), ["temperature=missing", "humidity=missing"]],
    ["no JSON object", ok("I can't see a display"), ["no JSON object"]],
    ["unparseable JSON", ok("{not json}"), ["could not be parsed"]],
    ["empty choices", { choices: [] }, ["no choices"]],
    ["error object on the choice", { choices: [{ error: { message: "provider failed" } }] }, ["provider failed"]],
    ["top-level error object", { error: { message: "upstream failed" } }, ["upstream failed"]],
  ])("explains an unreadable answer: %s", (_label, body, parts) => {
    const detail = reasonFor(body);
    for (const part of parts) expect(detail).toContain(part);
  });

  it("never includes the raw model text", () => {
    expect(reasonFor(ok("My private thoughts are not JSON"))).not.toContain("private thoughts");
  });
});

describe("readingMessage", () => {
  it("reports both values", () => {
    expect(readingMessage({ temperature: 19, humidity: 29 })).toBe("Read 19.0 °C, 29 % — check the values");
  });

  it("reports temperature only", () => {
    expect(readingMessage({ temperature: 19, humidity: null })).toBe(
      "Read 19.0 °C. Couldn't read humidity — enter it by hand.",
    );
  });

  it("reports humidity only", () => {
    expect(readingMessage({ temperature: null, humidity: 29 })).toBe(
      "Read 29 %. Couldn't read temperature — enter it by hand.",
    );
  });
});
