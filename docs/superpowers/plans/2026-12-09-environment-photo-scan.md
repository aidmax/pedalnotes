# Environment Photo Scan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Environment section of a cycling entry, an opt-in "Scan thermometer" button opens an in-app camera; one shutter press sends the frame to a vision model through OpenRouter and fills Temperature and Humidity. The photo is never stored on the device.

**Architecture:** Pure logic lives in `lib/` (error catalogue, OpenRouter request/response, frame capture) so it is testable in jsdom. A `CameraCapture` viewfinder component owns the camera stream; an `EnvironmentScan` component runs the idle → camera → reading flow and reports a validated reading; `home.tsx` only gates it on settings and applies the reading to the form. Settings gain three keys (`photoScanEnabled`, `openRouterApiKey`, `scanModel`).

**Tech Stack:** React 19, TypeScript, react-hook-form, Vitest + Testing Library (jsdom), lucide-react, `fetch` to OpenRouter (no SDK).

**Spec:** `docs/superpowers/specs/2026-12-09-environment-photo-scan-design.md`

## Global Constraints

- Feature is opt-in: `photoScanEnabled` defaults to `false`; with it off, behaviour and network use are unchanged.
- Endpoint: `POST https://openrouter.ai/api/v1/chat/completions`, `Authorization: Bearer <key>`; **no** `HTTP-Referer` / `X-Title` headers; no SDK; no automatic retries; no telemetry.
- Default model `anthropic/claude-haiku-5.5`; dropdown: that, `openai/gpt-5-nano`, `qwen/qwen3.5-flash-02-23`, `google/gemini-3.1-flash-lite`, `anthropic/claude-sonnet-5.5`, plus "Custom…". Labels use tiers (default / cheapest / step up / strongest), never prices.
- Camera: `getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })`. No gallery or file-input fallback. Stop all tracks on every exit path.
- Frame: long edge ≤ 1280 px, JPEG quality 0.85, held in memory only; request timeout 30 s.
- Validation: temperature finite and within −40…60 °C, rounded to 1 decimal; humidity within 0…100. Invalid or `null` fields are left unchanged; both unusable → "unreadable".
- Never log or show the API key or image data. Trim whitespace from the pasted key.
- Settings stay in `"pedalnotes-settings"` with `{ version: 1, data }`; unknown keys dropped; missing keys take defaults.
- Commit messages: imperative, capitalised, no prefix (repo style). Commands: `npx vitest run <path>`, `npm run check`, `npm run test:run`.

## Review Focus

- Camera permission granted *after* the viewfinder was closed or unmounted must stop the stream immediately (camera LED must not stay on). → Task 5.
- A reading of `0 °C` or `0 %` is valid and must fill the field (falsy-value trap). → Tasks 3 and 7.
- Custom model ID left blank must fall back to the default model, not send an empty model. → Task 3.
- A scan answer arriving after the entry type changed, the section unmounted, or "Clear form" ran must be ignored (no toast, no field writes). → Tasks 6 and 7.
- Settings saved before this feature (missing keys) or hand-edited with wrong types must load without crashing and use defaults. → Task 1.

---

### Task 1: Branch, settings storage and model list

**Files:**
- Create: `client/src/lib/scan-models.ts`
- Modify: `client/src/hooks/use-settings.ts` (the `Settings` interface and the merge loop), `client/src/pages/home.tsx:62-64` (`SETTINGS_DEFAULTS`)
- Test: `client/src/test/hooks/use-settings.test.ts`

**Interfaces:**
- Produces: `Settings` gains `photoScanEnabled: boolean`, `openRouterApiKey: string`, `scanModel: string`. `scan-models.ts` exports `DEFAULT_SCAN_MODEL: string` and `SCAN_MODELS: ReadonlyArray<{ id: string; label: string }>` (the five models above with tier labels, default first).

- [ ] **Step 1: Branch and commit the docs.** `git fetch origin && git switch -c feature/environment-photo-scan origin/main`. The spec and this plan are untracked and carry over. Commit both: `git add docs/superpowers && git commit -m "Add environment photo scan design and plan"`.
- [ ] **Step 2: Write failing tests** in `use-settings.test.ts`. Extend the local `defaults` with `photoScanEnabled: false, openRouterApiKey: "", scanModel: "anthropic/claude-haiku-5.5"`, then add:
  - `"restores persisted string and boolean settings"`: stored `{ photoScanEnabled: true, openRouterApiKey: "sk-or-x", scanModel: "openai/gpt-5-nano" }` → `settings` equals that plus `showTrainerRoadMetrics: false`.
  - `"setSetting persists a string setting"`: `setSetting("openRouterApiKey", "sk-or-y")` → stored `data.openRouterApiKey === "sk-or-y"`.
  - `"ignores stored values whose type differs from the default"` (Review Focus): stored `{ photoScanEnabled: "yes", openRouterApiKey: 123, scanModel: true }` → all three equal their defaults.
  - `"settings saved before photo scan existed load with defaults"` (Review Focus): stored `{ showTrainerRoadMetrics: true }` → `showTrainerRoadMetrics` true and the three new keys at defaults.
- [ ] **Step 3: Run** `npx vitest run client/src/test/hooks/use-settings.test.ts`. Expected: new tests FAIL.
- [ ] **Step 4: Implement.** Add the three keys to `Settings`; change the merge loop so a stored value is accepted when `typeof stored === typeof defaults[key]` (replacing the boolean-only check; unknown keys still dropped). Create `scan-models.ts`. Set `SETTINGS_DEFAULTS` in `home.tsx` to `photoScanEnabled: false, openRouterApiKey: "", scanModel: DEFAULT_SCAN_MODEL`.
- [ ] **Step 5: Run** the test file and `npm run check`. Expected: PASS, no type errors.
- [ ] **Step 6: Commit** `Store string settings and add photo scan settings keys`.

### Task 2: Settings panel controls

**Files:**
- Modify: `client/src/components/ui/settings-panel.tsx`, `client/src/pages/home.tsx` (both `<SettingsPanel>` usages: quick mode ~line 673 and full mode ~line 1550)
- Test: `client/src/test/components/settings-panel.test.tsx` (new)

**Interfaces:**
- Consumes: `Settings`, `SCAN_MODELS`.
- Produces: `SettingsPanel` props become `{ open: boolean; onOpenChange: (open: boolean) => void; settings: Settings; onSettingChange: <K extends keyof Settings>(key: K, value: Settings[K]) => void }` (replaces `showTrainerRoadMetrics` / `onShowTrainerRoadMetricsChange`). Home passes `settings={settings} onSettingChange={setSetting}`.

- [ ] **Step 1: Write failing tests.** Render `<SettingsPanel open settings={...} onSettingChange={spy} onOpenChange={() => {}} />`:
  - `"TrainerRoad switch still reports showTrainerRoadMetrics"`: click switch named "Show TrainerRoad metrics" → `spy("showTrainerRoadMetrics", true)`.
  - `"hides key and model fields while photo scan is off"`: `queryByLabelText("OpenRouter API key")` and `queryByLabelText("Scan model")` are null.
  - `"toggling the photo scan switch reports photoScanEnabled"`: switch named "Scan environment from photo" → `spy("photoScanEnabled", true)`.
  - `"shows a password-type key field and the disclosure when on"`: `getByLabelText("OpenRouter API key")` has `type="password"`; the text `The photo is sent to OpenRouter and the model provider to be read. PedalNotes does not store it. Your API key is kept in this browser's localStorage in plain text, so use a key with a small credit limit.` is present.
  - `"trims whitespace from a pasted key"`: change to `"  sk-or-abc \n"` → `spy("openRouterApiKey", "sk-or-abc")`.
  - `"model dropdown lists the five models and Custom…"` and `"choosing a listed model reports its id"` (`spy("scanModel", "openai/gpt-5-nano")`).
  - `"choosing Custom… reveals a Custom model ID field and typing reports scanModel"`.
  - `"a stored model outside the list shows as Custom… with its id in the field"`.
- [ ] **Step 2: Run** `npx vitest run client/src/test/components/settings-panel.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Switch (`role="switch"`, same styling as the existing one, `aria-label="Scan environment from photo"`) with a one-line description; when on, reveal: key `<input type="password" autoComplete="off">` labelled "OpenRouter API key" (trim in `onChange`), a native `<select>` labelled "Scan model" (options from `SCAN_MODELS` plus value `"__custom__"` "Custom…"), and the disclosure text. Keep a local `customSelected` state initialised to "stored model is not in `SCAN_MODELS`"; selecting Custom… sets it without changing the stored model, selecting a listed model clears it and reports the id; the "Custom model ID" text input (label exact) reports `scanModel` as typed. Update both usages in `home.tsx`.
- [ ] **Step 4: Run** the test file and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `Add photo scan controls to the settings panel`.

### Task 3: OpenRouter request, response parsing and error catalogue

**Files:**
- Create: `client/src/lib/scan-errors.ts`, `client/src/lib/environment-scan.ts`
- Test: `client/src/test/lib/environment-scan.test.ts` (new)

**Interfaces:**
- Produces (`scan-errors.ts`): `type ScanErrorCode = "offline" | "camera-unavailable" | "camera-denied" | "camera-not-found" | "camera-busy" | "camera-interrupted" | "capture-failed" | "network" | "timeout" | "invalid-key" | "no-credit" | "rate-limited" | "model-unavailable" | "model-unsupported" | "provider-error" | "unreadable"`; `SCAN_ERROR_MESSAGES: Record<ScanErrorCode, string>` with the copy in the table below; `class ScanError extends Error { readonly code: ScanErrorCode }` whose `message` is `SCAN_ERROR_MESSAGES[code]`.
- Produces (`environment-scan.ts`): `SCAN_TIMEOUT_MS = 30_000`; `interface EnvironmentReading { temperature: number | null; humidity: number | null }`; `buildScanRequestBody(model: string, imageDataUrl: string): object`; `parseScanResponse(body: unknown): EnvironmentReading` (throws `ScanError("unreadable")` when both fields are unusable); `readingMessage(reading: EnvironmentReading): string`; `scanEnvironment(opts: { apiKey: string; model: string; imageDataUrl: string; signal?: AbortSignal; fetchFn?: typeof fetch }): Promise<EnvironmentReading>`.

Error copy (exact; tests and UI use it):

| code | message |
|---|---|
| offline | Scanning needs a connection. Enter the values by hand. |
| camera-unavailable | The camera isn't available here. Enter the values by hand. |
| camera-denied | Camera access is blocked. Allow it in your browser's site settings, or enter the values by hand. |
| camera-not-found | No camera was found. Enter the values by hand. |
| camera-busy | The camera is in use by another app. |
| camera-interrupted | The camera was interrupted. |
| capture-failed | Couldn't capture the photo, try again. |
| network | Couldn't reach OpenRouter. |
| timeout | OpenRouter took too long to answer. |
| invalid-key | OpenRouter rejected the key. Check it in Settings. |
| no-credit | OpenRouter credit is used up. |
| rate-limited | Rate-limited, try again in a moment. |
| model-unavailable | That model isn't available. Choose another in Settings. |
| model-unsupported | This model can't read photos. Choose another in Settings. |
| provider-error | The model provider had a problem. Try again or choose another model. |
| unreadable | Couldn't read the display. Try less glare and fill more of the frame. |

- [ ] **Step 1: Write failing tests** (helpers: `ok = (content: string) => ({ choices: [{ message: { content } }] })`, `respond = (status, body) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))`):
  - `"sends one POST to OpenRouter with key, model, image and a JSON-schema response format"`: with `apiKey: " sk-or-1 "`, `model: "openai/gpt-5-nano"` assert `url === "https://openrouter.ai/api/v1/chat/completions"`, `method === "POST"`, `headers.Authorization === "Bearer sk-or-1"`, no header named `http-referer` or `x-title` (case-insensitive), body `model`, an `image_url` part whose `url` is the data URL, a text part, `response_format.type === "json_schema"`.
  - `"prompt tells the model the lower row is a clock beside the humidity"`: body text contains `clock`, `null` and `°F`.
  - `"blank model falls back to the default"` (Review Focus): `model: "  "` → body `model === DEFAULT_SCAN_MODEL`.
  - Parsing, via `parseScanResponse(ok(...))`: `{"temperature_c":19.04,"humidity_percent":29}` → `{ temperature: 19, humidity: 29 }`; zeros `{"temperature_c":0,"humidity_percent":0}` → `{ temperature: 0, humidity: 0 }` (Review Focus); JSON wrapped in prose or ```json fences → parsed; numeric strings `"19.0"` accepted, `"29%"` and `"abc"` rejected per field; temperature `75` or `-50` → null; humidity `101` or `-1` → null; one null field → the other still returned; both null/unusable, non-JSON, empty `choices`, null `content`, or `{ error: {...} }` → throws `ScanError` with code `"unreadable"`.
  - `it.each` HTTP status → code: 401 invalid-key, 402 no-credit, 429 rate-limited, 404 model-unavailable, 400 model-unsupported, 408 timeout, 500 provider-error, 503 provider-error, 403 provider-error; a 200 whose body contains `error` → `unreadable`.
  - `"maps a fetch TypeError to network"`; `"aborts after SCAN_TIMEOUT_MS with code timeout"` (fake timers; fetchFn rejects `AbortError` when its `signal` aborts); `"a caller abort rejects with AbortError and is not a ScanError"`.
  - `"error messages never contain the API key"`: failing 401 call with `apiKey: "sk-or-secret"` → `error.message` lacks it.
  - `readingMessage`: both → `Read 19.0 °C, 29 % — check the values`; temperature only → `Read 19.0 °C. Couldn't read humidity — enter it by hand.`; humidity only → `Read 29 %. Couldn't read temperature — enter it by hand.`
- [ ] **Step 2: Run** `npx vitest run client/src/test/lib/environment-scan.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement `scan-errors.ts`** with the table above.
- [ ] **Step 4: Implement `environment-scan.ts`.** Request body: `model`, one user message with a text part (`SCAN_PROMPT` constant; wording is yours but must carry: digital thermo-hygrometer LCD; top row is the temperature; bottom row is a clock `HH:MM` next to the humidity, a number followed by `%`, and the clock is not a measurement; ignore the smiley and MAX/MIN labels; convert °F to °C; `null` for anything not clearly legible; never guess) and an `image_url` part; `response_format` JSON schema `environment_reading` (`temperature_c` and `humidity_percent`, number-or-null, both required, `additionalProperties: false`, `strict: true`). Also set `provider: { require_parameters: true }` — before relying on it, confirm both the `response_format` shape and this routing option against the current OpenRouter docs (structured outputs and provider routing) and remove/adjust whatever they do not support. Parsing extracts the first `{…}` object from the content string, accepts numbers or entirely-numeric strings, applies the range rules in Global Constraints. `scanEnvironment` trims the key, uses `DEFAULT_SCAN_MODEL` for a blank model, owns an internal `AbortController` linked to `signal` plus a `SCAN_TIMEOUT_MS` timer, and maps outcomes per the tests; log nothing containing the key.
- [ ] **Step 5: Run** the test file and `npm run check`. Expected: PASS.
- [ ] **Step 6: Commit** `Add OpenRouter environment reading and scan error catalogue`.

### Task 4: Camera access and frame capture

**Files:**
- Create: `client/src/lib/capture-frame.ts`
- Test: `client/src/test/lib/capture-frame.test.ts` (new)

**Interfaces:**
- Consumes: `ScanError`.
- Produces: `MAX_EDGE = 1280`, `JPEG_QUALITY = 0.85`; `scaledSize(width: number, height: number, maxEdge: number): { width: number; height: number }`; `captureFrame(video: HTMLVideoElement, createCanvas?: () => HTMLCanvasElement): string` (JPEG data URL; throws `ScanError("capture-failed")`); `mapCameraError(err: unknown): ScanError`; `openCamera(): Promise<MediaStream>`.

- [ ] **Step 1: Write failing tests:**
  - `scaledSize`: `(4000, 3000, 1280)` → `{ 1280, 960 }`; portrait `(1080, 1920, 1280)` → `{ 720, 1280 }`; `(800, 600, 1280)` unchanged.
  - `captureFrame` with a fake canvas (`getContext: () => ({ drawImage }), toDataURL`) and a video `{ videoWidth: 4000, videoHeight: 3000 }`: canvas sized 1280×960, `drawImage` called once, `toDataURL` called with `("image/jpeg", 0.85)`, returns its string. `videoWidth: 0` → throws code `capture-failed`; `getContext` returning null → `capture-failed`.
  - `mapCameraError`: `DOMException` names `NotAllowedError` → `camera-denied`; `NotFoundError` → `camera-not-found`; `NotReadableError` → `camera-busy`; anything else → `camera-unavailable`.
  - `openCamera`: with `navigator.mediaDevices` undefined rejects `camera-unavailable`; otherwise calls `getUserMedia` with exactly the constraints in Global Constraints and resolves the stream; a rejected `getUserMedia` is mapped via `mapCameraError`.
- [ ] **Step 2: Run** `npx vitest run client/src/test/lib/capture-frame.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the four functions in `capture-frame.ts` (default `createCanvas` is `document.createElement("canvas")`).
- [ ] **Step 4: Run** the test file and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `Add camera access and frame capture helpers`.

### Task 5: Viewfinder component

**Files:**
- Create: `client/src/components/ui/camera-capture.tsx`
- Test: `client/src/test/components/camera-capture.test.tsx` (new)

**Interfaces:**
- Consumes: `openCamera`, `captureFrame`, `ScanError`.
- Produces: `CameraCapture(props: { onCapture: (dataUrl: string) => void; onClose: () => void; onError: (error: ScanError) => void })`: full-screen overlay with a `<video autoPlay playsInline muted>`, a shutter button `aria-label="Take photo"` (disabled until the video's `playing` event), and a close button `aria-label="Close camera"`.

- [ ] **Step 1: Write failing tests** with `vi.mock("@/lib/capture-frame")`; a fake stream `{ getTracks: () => [track] }` where `track = { stop: vi.fn(), addEventListener }`:
  - `"shutter is disabled until the video is playing"`, then enabled after `fireEvent(video, new Event("playing"))`.
  - `"capturing reports the data URL and stops every track"`.
  - `"close stops tracks and calls onClose"`.
  - `"unmounting stops tracks"`.
  - `"a stream that resolves after unmount is stopped immediately"` (Review Focus): unmount before `openCamera`'s promise resolves; resolve it; assert `track.stop` called and `onCapture` never called.
  - `"openCamera rejection reports the ScanError and not onCapture"`.
  - `"a track ending reports camera-interrupted and stops tracks"` (invoke the `ended` listener); `"page becoming hidden reports camera-interrupted"` (set `document.visibilityState` hidden, dispatch `visibilitychange`).
  - `"capture failure reports capture-failed and still stops tracks"`.
- [ ] **Step 2: Run** `npx vitest run client/src/test/components/camera-capture.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Open the camera in an effect with a cancelled flag; attach the stream to the video via ref; one `stopStream` function used by every exit path; register `ended` listeners and a `visibilitychange` listener, removed on cleanup. Style to match the app (light/dark Tailwind, large touch-sized shutter).
- [ ] **Step 4: Run** the test file and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `Add in-app camera viewfinder component`.

### Task 6: Scan flow component

**Files:**
- Create: `client/src/components/ui/environment-scan.tsx`
- Test: `client/src/test/components/environment-scan.test.tsx` (new)

**Interfaces:**
- Consumes: `CameraCapture`, `scanEnvironment`, `readingMessage`, `ScanError`, `useToast`.
- Produces: `EnvironmentScan(props: { apiKey: string; model: string; onReading: (reading: EnvironmentReading) => void })`. Renders a button "Scan thermometer" (lucide `Camera` icon). Phases `idle → camera → reading → idle`. While reading, the button is disabled and shows "Reading…" next to a "Cancel scan" button. Success: `onReading(reading)` then `toast({ title: "Environment scanned", description: readingMessage(reading) })`. Failure: `toast({ title: "Scan failed", description: error.message, variant: "destructive" })`; an unknown error is treated as `provider-error`.

- [ ] **Step 1: Write failing tests** (mock `@/hooks/use-toast` with a `toast` spy, `@/components/ui/camera-capture` with a stub exposing buttons that call `onCapture("data:image/jpeg;base64,AAA")`, `onClose`, `onError(new ScanError("camera-denied"))`, and only `scanEnvironment` from `@/lib/environment-scan`, keeping `readingMessage` real via `vi.importActual`):
  - `"offline: shows the offline message and does not open the camera"` (`navigator.onLine` false).
  - `"scan then capture calls scanEnvironment with key, model and image, then onReading and a success toast"`.
  - `"camera error shows the error toast and returns to idle"`; `"closing the camera returns to idle with no toast"`.
  - `"scanEnvironment ScanError shows its message"`; `"an unexpected error shows the provider-error message"`.
  - `"buttons are disabled and a second scan is ignored while reading"`.
  - `"Cancel scan aborts the request, shows no toast and calls no onReading"`.
  - `"unmounting during a scan aborts it and ignores the answer"` (Review Focus): resolve `scanEnvironment` after unmount; assert no `onReading`, no toast.
- [ ] **Step 2: Run** `npx vitest run client/src/test/components/environment-scan.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep an `AbortController` and a mounted flag in refs; abort on unmount and on cancel; ignore `AbortError` and any answer after abort/unmount.
- [ ] **Step 4: Run** the test file and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `Add environment scan flow component`.

### Task 7: Wire into the form, integration test and docs

**Files:**
- Modify: `client/src/pages/home.tsx` (Environment section ~line 1093; the clear-form handler ~line 427), `CLAUDE.md`, `README.md`
- Test: `client/src/test/components/home-environment-scan.test.tsx` (new)

**Interfaces:**
- Consumes: `EnvironmentScan`, `EnvironmentReading`, settings keys.

- [ ] **Step 1: Write failing integration tests** (in the style of `home-environment.test.tsx`; `localStorage.clear()` in `beforeEach`; seed `"pedalnotes-settings"` with `{ version: 1, data: { showTrainerRoadMetrics: false, photoScanEnabled: true, openRouterApiKey: "sk-or-test", scanModel: "anthropic/claude-haiku-5.5" } }`; mock `@/components/ui/camera-capture` with a stub whose button calls `onCapture("data:image/jpeg;base64,AAA")`; `vi.stubGlobal("fetch", …)` returning an OpenRouter-shaped body):
  - `"scan button is hidden when photo scan is off or the key is empty"` (two seeds).
  - `"a successful scan fills temperature and humidity and shows them in the Markdown preview"` (19.0 / 29 → `Temp: 19 °C`, `Hum: 29%`).
  - `"a reading of 0 °C and 0 % fills both fields"` (Review Focus).
  - `"a partial reading fills only the readable field and leaves the other as typed"`.
  - `"a failed scan leaves typed values untouched"` (fetch returns 401).
  - `"Clear form during a scan discards the late answer"` (Review Focus): start the scan with a fetch that resolves on demand, click Clear form, resolve → fields stay empty.
  - `"switching entry type during a scan discards the late answer"`: switch to a rest entry mid-scan, resolve the fetch, switch back → temperature and humidity are still empty; also assert the scan button is absent while the rest entry is shown.
  - `"nothing from the photo is persisted"`: after a successful scan and the draft debounce (500 ms), no `localStorage` value contains `data:image`.
- [ ] **Step 2: Run** `npx vitest run client/src/test/components/home-environment-scan.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement in `home.tsx`.** Above the temperature/humidity grid render `<EnvironmentScan key={scanEpoch} apiKey={settings.openRouterApiKey} model={settings.scanModel} onReading={applyEnvironmentReading} />` only when `settings.photoScanEnabled && settings.openRouterApiKey`. `applyEnvironmentReading` calls `form.setValue(name, value, { shouldDirty: true })` for each non-null field (use `!== null`, never truthiness). Add `const [scanEpoch, setScanEpoch] = useState(0)` and increment it in the clear-form handler so an in-flight scan is aborted by the remount.
- [ ] **Step 4: Update docs.** `CLAUDE.md`: add the new files to Directory Structure and Key Files; in Settings Persistence add the three keys and that the merge now accepts type-matching strings; add an "Environment Photo Scan" section (opt-in, camera-only, nothing stored, OpenRouter direct call, validation ranges, error catalogue location `lib/scan-errors.ts`, Stage 2 deferred: HRV split + screenshots). `README.md`: a Features bullet, and change the Philosophy line to `**Your data stays yours** — everything lives in your browser's localStorage (the optional photo scan sends one photo to OpenRouter each time you use it)`.
- [ ] **Step 5: Run** `npm run test:run`, `npm run check`, `npm run build`. Expected: all PASS / build succeeds.
- [ ] **Step 6: Commit** `Wire environment photo scan into the cycling form`.

### Task 8: Manual acceptance on the phone (needs the user)

**Files:** none.

- [ ] **Step 1: Serve over a secure context.** Camera access fails on plain-HTTP LAN addresses. Either deploy a preview over HTTPS, or run `npm run dev` and use `adb reverse tcp:5173 tcp:5173` then open `http://localhost:5173` on the phone (localhost counts as secure). The user chooses.
- [ ] **Step 2: In Settings** enable "Scan environment from photo", paste an OpenRouter key (small credit limit), keep the default model.
- [ ] **Step 3: Scan the thermometer** (`19.0 °C`, `29 %`, clock `14:54` beside the humidity). Expected: fields read 19 and 29; toast shows the reading; no new photo appears in the phone's gallery.
- [ ] **Step 4: Try each failure on purpose:** airplane mode (offline message), a wrong key (key message), camera permission blocked (permission message), cover the lens (unreadable message).
- [ ] **Step 5: Compare models** (optional, with the user's go-ahead because it sends photos to OpenRouter): repeat Step 3 with each dropdown model and record which read it correctly; decide whether to change the default.
