# Environment photo scan — design (stage 1)

Status: draft for approval · Date: 2026-12-09 · Size: small change

## Intent and why

When logging a cycling workout, the user often records the room/outdoor temperature and humidity from a
standalone LCD thermo-hygrometer (e.g. a "bood TM705": large grey-on-grey LCD, temperature on the top
row, a clock and the humidity side by side on the bottom row). Typing two numbers from a small display is
friction. The user wants to point the phone at the device and have **Temperature (°C)** and
**Humidity (%)** filled in automatically.

## Goals

- One tap in the Environment section opens an in-app camera; one shutter press fills the two fields.
- The photo is **never saved to the phone**: no gallery chooser, no file written, nothing to delete afterwards.
- Opt-in and off by default; the rest of the app keeps working exactly as before (offline, no network use)
  when the feature is off.
- As simple as possible: a single image, two fields, no schema change.

## Non-goals (stage 1)

- HRV / HRV4Training screenshot scanning, the split of `hrv` into readiness score + advice, and any
  multi-image flow. See "Stage 2 notes".
- Picking an existing photo from the gallery (deliberately excluded).
- On-device OCR, "Sign in with OpenRouter" (OAuth), or any PedalNotes backend.
- Scanning for rest / other entry types (the Environment section exists only for cycling).

## Anti-goals (would make this a failure even if it technically works)

- A copy of the image ends up on the device (gallery, localStorage, Cache Storage, service worker cache).
- Wrong numbers silently written into the form. Unreadable or implausible values must be left out and the
  user told, never guessed.
- The default app behaviour changes for people who never enable the feature.

## Constraints

- Static React/Vite PWA, no backend, deployed to S3/CloudFront. Service worker: Workbox precache,
  `runtimeCaching: []`.
- Camera access needs a secure context. The installed PWA already requires HTTPS.
- The user's phone is Android (Chrome PWA). iOS should degrade gracefully (error message), not break.
- Repo conventions: Vitest + Testing Library, `@/` and `@shared/` aliases, settings persisted via
  `useSettings` in `"pedalnotes-settings"`, toasts via `useToast`, form values set with
  `form.setValue(name, value, { shouldDirty: true })`.
- The environment fields (`temperature`, `humidity`, Environment section) are on `main` (PR #30, merged
  2026-12-09). Branch the implementation from an up-to-date `main`.

## Approaches considered

**How the image is acquired (the decisive choice)**

1. *File input with `capture="environment"`.* Simplest, but the phone's camera app takes the picture and
   saves it to the gallery; a web page cannot delete it, and some phones show a gallery chooser anyway.
   Violates the main goal. **Rejected.**
2. *In-app camera via `navigator.mediaDevices.getUserMedia`.* Live viewfinder inside PedalNotes; a frame is
   drawn to a canvas in memory, so nothing is written to storage and no EXIF/GPS exists. Costs a small
   viewfinder component and a camera permission prompt. **Chosen** (the only option that meets the goal).

**How the image is read**

1. *On-device OCR.* Keeps images local, but is unreliable on seven-segment LCD digits and adds MBs of
   WASM. **Rejected by the user.**
2. *Vision model through OpenRouter, called directly from the browser, opt-in.* **Chosen by the user.**
   OpenRouter answers CORS preflights for any origin and allows the `Authorization` header (checked
   2026-12-09), so no proxy or SDK is needed.

**Scan entry points** (relevant for stage 2): one button per section with a section-specific prompt, vs. one
universal button that classifies images. **Per-section chosen**; stage 1 has just the Environment one.

## Design

### Settings (opt-in)

- New settings in `pedalnotes-settings`: `photoScanEnabled: boolean` (default `false`),
  `openRouterApiKey: string` (default `""`), `scanModel: string` (default `"anthropic/claude-haiku-5.5"`).
- `use-settings.ts` currently merges only boolean values from storage; change the merge to accept a stored
  value when its type matches the default's type. Unknown keys are still dropped; version stays 1.
- `SettingsPanel`: a switch "Scan environment from photo". When on, it reveals a password-type input for the
  OpenRouter key and a model dropdown (below) with a "Custom…" option that shows a free-text model ID.
- Settings copy states plainly: the photo is sent to OpenRouter and the model provider for reading, is not
  stored by PedalNotes, and the API key is kept in this browser's localStorage in plain text, so use a key
  with a small credit limit.
- Model dropdown (labels use tiers, not prices, which drift): `anthropic/claude-haiku-5.5` (default),
  `openai/gpt-5-nano` (cheapest), `qwen/qwen3.5-flash-02-23` (cheapest), `google/gemini-3.1-flash-lite`
  (step up), `anthropic/claude-sonnet-5.5` (strongest), Custom.

### Scan flow

1. The Environment section shows a "Scan thermometer" button only when `photoScanEnabled` is on and a key
   is set (and, naturally, only for cycling entries).
2. Tap → full-screen viewfinder (`facingMode: { ideal: "environment" }`, ideal 1920×1080, no audio) with a
   shutter button and a close button.
3. Shutter → draw the current video frame to a canvas scaled so the long edge is ≤ 1280 px, encode as JPEG
   (~0.85), **stop all camera tracks immediately**, close the viewfinder.
4. Show a "Reading…" state (cancellable via `AbortController`, ~30 s timeout) and call OpenRouter.
5. Fill only the fields the model returned and that pass validation, with `shouldDirty: true`. Show a
   toast such as "Read 19.0 °C, 29 % — check the values". Overwriting an existing value is intended.
6. The image data lives only in memory for the duration of the call, then is dropped. No review screen:
   the two fields are the check, and the device is in front of the user.

### OpenRouter request

- `POST https://openrouter.ai/api/v1/chat/completions` with `fetch`; `Authorization: Bearer <key>`.
  No optional attribution headers (`HTTP-Referer`, `X-Title`): keep requests minimal.
- Message content: a text part (the instruction) plus an `image_url` part holding a
  `data:image/jpeg;base64,…` URL.
- Ask for structured output (`response_format` JSON schema) returning
  `{ temperature_c: number | null, humidity_percent: number | null }`. The builder should check the current
  OpenRouter docs for structured-output usage and for restricting routing to providers that support the
  requested parameters, and handle a model that returns prose around the JSON.
- Prompt essentials (builder writes the wording): this is a digital thermo-hygrometer LCD; the top row is the
  temperature; the **bottom row shows a clock (`HH:MM`) next to the humidity (a number followed by `%`)**: the
  clock is not a measurement; ignore the smiley/comfort icon and MAX/MIN labels; if the unit shown is °F,
  convert to °C; use `null` for anything not clearly legible; never guess.

### Error handling

Principles:

- **Fail closed.** On any error the form is untouched. A partial result fills only the fields that passed
  validation; everything else is left as it was and named in the message.
- **Release the camera on every exit path**: capture, close button, error, page hidden/backgrounded
  (`visibilitychange`), track `ended`, component unmount.
- **Manual entry is never blocked.** Every error is one plain sentence saying what to do; the fields stay
  editable. No gallery fallback.
- **No automatic retries** (each call costs money; retrying is a fresh scan) and **no telemetry**. Never log
  or display the API key or image data; `console.error` may log a redacted error for debugging.
- **Discard stale results.** Abort the request (`AbortController`) and ignore any answer if the Environment
  section unmounts, the entry type changes, "Clear form" runs, or the user cancels. Ignore a second shutter
  or scan press while one is in flight. Trim whitespace from the pasted key.

Failure modes:

| Stage | Failure | Behaviour |
|---|---|---|
| Before opening the camera | `navigator.onLine === false` | Message "Scanning needs a connection"; camera not opened (avoids a wasted photo). |
| Camera | `mediaDevices.getUserMedia` missing (insecure context, unsupported browser) | Message that the camera is unavailable here; enter values by hand. |
| Camera | `NotAllowedError` | Message that camera access is blocked and how to allow it in the browser's site settings. |
| Camera | `NotFoundError`, `NotReadableError` (no camera / in use by another app) | Specific message for each. |
| Camera | Stream drops or page is backgrounded | Close the viewfinder, release the camera, short message. |
| Capture | Video not ready (`videoWidth` is 0), canvas/encode failure | Shutter disabled until the video is playing; on encode failure "Couldn't capture, try again". |
| Network | Unreachable (fetch `TypeError`) | Message "Couldn't reach OpenRouter". |
| Network | No answer within ~30 s | Abort; timeout message. User cancel is silent. |
| OpenRouter | HTTP 401 | "OpenRouter rejected the key": points to Settings. |
| OpenRouter | HTTP 402 | "OpenRouter credit is used up". |
| OpenRouter | HTTP 429 | "Rate-limited, try again in a moment". |
| OpenRouter | HTTP 404 / model retired / no provider | "That model isn't available, choose another in Settings". |
| OpenRouter | HTTP 400 (e.g. model can't take images or structured output) | "This model can't read photos, choose another in Settings". |
| OpenRouter | HTTP 5xx / provider error | "The model provider had a problem, try again or choose another model". |
| Response | Empty `choices`, null content, refusal, or an `error` object inside an HTTP 200 body | Treated as a failed read; same message as unreadable. |
| Response | Not JSON, or JSON wrapped in prose / code fences | Extract the first JSON object; if none, unreadable. |
| Response | Wrong types | Accept numbers, and strings that are entirely numeric; reject anything else per field. |
| Response | `null` or out-of-range value | Field left unchanged and named in the message. Temperature must be finite and within −40…60 °C (rounded to 1 decimal); humidity within 0…100. |
| Response | Both fields unusable | "Couldn't read the display": suggest less glare and filling more of the frame. |
| Settings | `localStorage` write fails (quota) | Existing behaviour: setting works in memory; no extra UI. |

Status-code meanings follow OpenRouter's documented error codes; the builder confirms them against the
current docs, and must also handle an error reported inside a 200 body.

### Privacy and caching

- The image is never written anywhere. The OpenRouter call is a POST and the service worker has no runtime
  caching, so nothing is cached; the form draft persists only form values, as today.
- README and CLAUDE.md say "everything lives in your browser" / "no backend": update them to describe the
  opt-in exception (and the new settings keys, and the new files).

## Suggested structure (builder's call)

Keep the logic pure and testable, because jsdom has no camera or `canvas.toBlob`:

- `client/src/lib/environment-scan.ts` — build the request, parse and validate the response.
- `client/src/lib/capture-frame.ts` — video frame → downscaled JPEG (injected into the component for tests).
- `client/src/components/ui/camera-capture.tsx` — viewfinder, shutter, close, track cleanup.
- Wire-up in `home.tsx` (Environment section) and `settings-panel.tsx`; merge change in `use-settings.ts`.

## Testing

- Unit: request building; response validation (valid, null fields, humidity > 100, non-numeric, malformed
  JSON, prose around JSON, numeric strings, `error` inside a 200 body, empty `choices`); HTTP error mapping.
- Failure paths (mocked): offline blocks opening the camera; each camera error maps to its message; camera
  tracks are stopped on capture, close, error and unmount; a result arriving after unmount, entry-type
  change or "Clear form" is ignored; a second press while in flight is ignored; timeout aborts; the API key
  never appears in a message.
- `use-settings`: string settings persist, merge, and fall back to defaults; existing boolean behaviour
  unchanged.
- Component/integration (mock `getUserMedia`, the frame capture, and `fetch`, in the style of
  `home-environment.test.tsx`): button hidden when off or no key; successful scan fills both fields;
  partial result fills one; failure leaves fields untouched; tracks are stopped after capture and on close.
- Manual acceptance on the user's phone: scan the sample photo (`19.0 °C`, `29 %`, clock `14:54` beside the
  humidity) with each model in the dropdown and pick the default from the results. This sends the photo to
  OpenRouter with the user's key, so it needs the user's go-ahead.

## Left to the builder

Exact prompt wording; viewfinder styling and layout (light/dark); timeout value; error-message wording;
file names; how the model dropdown and "Custom…" field are laid out in the settings dialog.

## Calls made by the author (not yet confirmed by the user)

Direct `fetch` instead of an SDK; default model `anthropic/claude-haiku-5.5`; no review screen; 1280 px JPEG;
overwrite-on-scan; plausibility ranges; one-line disclosure in settings; no OpenRouter attribution headers;
tier labels instead of prices in the model dropdown; no automatic retries and no "Try again" that reuses the
captured frame (retry is a fresh scan); offline check before the camera opens; no telemetry.

## Stage 2 notes (out of scope, recorded so the thinking isn't lost)

- Split the free-text `hrv` into `hrvScore` (number, the HRV4Training readiness score, e.g. 7.1) and
  `hrvAdvice` (text, e.g. "Proceed as planned"); markdown `HRV: 7.1` / `HRV advice: …`. Migrate saved
  drafts (leading number → score, rest → advice).
- HRV4Training needs up to three screenshots: home (score, advice, heart rate), History › rMSSD
  (value of the point labelled "Today"), History › Heart rate. Merge them; report instead of guess when no
  "Today" point is visible.
- Android saves every screenshot the moment it is taken, which conflicts with "keep no image on the phone".
  Needs its own answer (e.g. reading an image from the clipboard).
