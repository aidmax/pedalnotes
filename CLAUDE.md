# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

PedalNotes — a privacy-focused static React web application for cyclists to log structured workout reflections and generate markdown training reports. Deployed as static files to AWS S3 with no backend server - all data persists in browser localStorage.

## Commands

### Development
```bash
npm run dev              # Start Vite dev server (localhost:5173)
npm run check            # TypeScript type checking
```

### Build & Deploy
```bash
npm run build            # Production build to dist/
npm run preview          # Preview production build locally
npm run deploy           # Build + upload to S3 with cache headers
npm run deploy-with-cloudfront  # Deploy + invalidate CloudFront cache
```

### Testing
```bash
npm test                 # Vitest watch mode
npm run test:run         # Single run (CI mode)
npm run test:coverage    # Generate coverage reports
npm run test:ui          # Interactive Vitest dashboard
npx vitest client/src/test/schema.test.ts           # Run specific file
npx vitest -t "should validate a complete workout"  # Run test by name
```

## Architecture

### Tech Stack
- React 19 + TypeScript + Vite
- Tailwind CSS + shadcn/ui (Radix primitives)
- React Hook Form + Zod validation
- Wouter for client-side routing
- Vitest + React Testing Library

### Directory Structure
```
client/src/
├── pages/home.tsx                    # Main workout form (primary component)
├── components/ui/                    # shadcn/ui components, plus environment-scan.tsx and camera-capture.tsx
├── lib/                              # scan-models, scan-errors, environment-scan, capture-frame (photo scan helpers)
├── hooks/
│   ├── use-form-persistence.ts       # Auto-save/restore form draft to localStorage
│   ├── use-section-state.ts          # Persisted open/closed state for form sections
│   ├── use-settings.ts               # Persisted app settings (TrainerRoad metrics, photo scan)
│   ├── use-theme.ts                  # Dark/light theme toggle
│   └── use-toast.ts                  # Toast notification system
└── test/                             # Vitest tests
shared/
└── schema-static.ts                  # Zod validation schema (active schema)
client/public/
├── pwa-192x192.png                   # PWA icon 192px
├── pwa-512x512.png                   # PWA icon 512px (also used as maskable)
└── apple-touch-icon.png              # Apple touch icon 180px
scripts/                              # AWS S3 deployment automation
```

### Key Files
- `client/src/pages/home.tsx` - Main form component with markdown generation
- `shared/schema-static.ts` - Zod schema defining workout data structure
- `client/src/hooks/use-form-persistence.ts` - Debounced form draft auto-save/restore
- `client/src/hooks/use-section-state.ts` - Persisted open/closed state for collapsible form sections
- `client/src/hooks/use-settings.ts` - Persisted app settings (TrainerRoad metrics visibility, environment photo scan)
- `client/src/components/ui/collapsible-section.tsx` - Reusable `<details>`-based collapsible section component
- `client/src/components/ui/settings-panel.tsx` - Settings modal (opened via gear icon in the header)
- `client/src/components/ui/environment-scan.tsx` - "Scan thermometer" button and its idle → camera → reading flow
- `client/src/components/ui/camera-capture.tsx` - In-app full-screen viewfinder (nothing is saved to the device)
- `client/src/lib/environment-scan.ts` - OpenRouter request, response parsing/validation, `scanEnvironment`
- `client/src/lib/scan-errors.ts` - `ScanError` (exact user-facing message per failure, plus an optional safe `detail` for the log) and `describeError`
- `client/src/lib/capture-frame.ts` - Camera access, frame → 1280px JPEG capture
- `client/src/lib/scan-models.ts` - Model dropdown list and `DEFAULT_SCAN_MODEL`

### PWA Setup
- `vite-plugin-pwa` generates the service worker (Workbox) and injects manifest link automatically
- Manifest config is in `vite.config.ts` → VitePWA plugin options
- `scope` and `start_url` are derived from Vite's `base` setting (respects `VITE_BASE_PATH`)
- Service worker uses `registerType: 'autoUpdate'` — no manual registration code needed
- Draft localStorage key: `"pedalnotes-draft"` (single draft, last-write-wins)

### Form Persistence
- `useFormPersistence(form, { key, debounceMs })` auto-saves on every change (500ms debounce)
- On mount, if a draft exists it calls `form.reset(parsed)` and sets `wasRestored = true`
- Corrupt/unparseable drafts are silently discarded (`console.error` logged)
- `QuotaExceededError` on write is caught; form still works without persistence
- `clearDraft()` removes the localStorage key and resets `wasRestored`

### Section State Persistence
- `useSectionState({ key, defaults })` manages open/closed state for each form section
- localStorage key: `"pedalnotes-sections"`; stored as `{ version: 1, data: Record<SectionId, boolean> }`
- On mount: reads stored state, merges defaults for any missing keys, drops unknown keys
- Version mismatch or malformed data falls back to defaults and overwrites stored value
- Default expansion: Daily Notes=open, Core Metrics=open, Reflection=open, Rest Day=open, Activity=open; Fueling/Environment/Performance/Recovery=collapsed
- `toggleSection(id)`, `setSection(id, open)`, `resetSections()` — writes persist immediately (no debounce)
- `QuotaExceededError` on write is caught; section states still work in memory
- Section states are independent from form draft; clearing the form does not reset section states
- Section IDs: `daily-notes`, `core-metrics`, `fueling`, `environment`, `performance-metrics`, `recovery-metrics`, `reflection`, `rest-day`, `activity`
- Visible sections depend on `entryType` — `expandAllOrCollapseAll` only affects currently visible sections; `daily-notes` is included in all three entry type section lists

### Settings Persistence
- `useSettings({ key, defaults })` manages persisted app-wide settings, opened via the gear icon in the header (`SettingsPanel`)
- localStorage key: `"pedalnotes-settings"`; stored as `{ version: 1, data: Settings }` (same envelope shape as section state)
- On mount: reads stored state, merges defaults for any missing keys, drops unknown keys; a stored value is accepted only when its type matches the default's type (settings are booleans or strings); version mismatch or malformed data falls back to defaults and overwrites stored value
- `setSetting(key, value)` — writes persist immediately (no debounce); `QuotaExceededError` on write is caught and settings still work in memory
- Photo scan settings (see "Environment Photo Scan"): `photoScanEnabled` (boolean, **default `false` — opt-in**), `openRouterApiKey` (string, default `""`, stored in plain text in localStorage), `scanModel` (string, default `anthropic/claude-haiku-5.5`)
- TrainerRoad setting: `showTrainerRoadMetrics` (boolean, **default `false` — opt-in**). When off, the `trainerRoadRpe` (TR-RPE, Core Metrics) and `trainerRoadLgt` (TR-LGT, Recovery Metrics) fields are hidden from the form and omitted from generated markdown, even if values were previously entered — same "hidden fields retain their values but don't appear in markdown output" behavior used for `entryType` switching. `generateMarkdown`/`generateCyclingMarkdown`/`generateRestMarkdown`/`generateOtherMarkdown` all take a `showTrainerRoadMetrics` parameter to enforce this.

### Environment Photo Scan
- Opt-in (Settings → "Scan environment from photo"); needs an OpenRouter API key pasted into Settings. With it off, the app makes no network calls.
- Cycling entries only: a "Scan thermometer" button at the top of the Environment section opens an in-app camera (`getUserMedia`, needs HTTPS). Camera-only on purpose: no gallery/file picker, so the photo is never saved to the phone. The frame lives in memory only (1280px JPEG), is sent to OpenRouter (`POST https://openrouter.ai/api/v1/chat/completions`, direct `fetch`, no SDK) and is then dropped; nothing is cached or persisted.
- The model's answer fills `temperature` and `humidity` through `form.setValue(..., { shouldDirty: true })`. Validation: temperature −40…60 °C (rounded to 1 decimal), humidity 0…100; invalid or `null` fields are left unchanged. A `0` reading is valid (compare with `!== null`).
- Fails closed: any error leaves the form untouched. Every failure has exact user-facing copy in `lib/scan-errors.ts`. No automatic retries, no telemetry. Every failure is logged once, in `EnvironmentScan`, as a `console.error` of the error `code` plus a safe `detail` (HTTP status and OpenRouter's message, camera error name, or why a reading was rejected); the key, the image and the raw model answer are never logged, and the toast text (`ScanError.message`) never includes the detail. "Clear form", unmounting the section or switching entry type aborts an in-flight scan and discards its answer.
- Stage 2 (not built): split `hrv` into a readiness score and advice, and scan HRV4Training screenshots. See `docs/superpowers/specs/2026-12-09-environment-photo-scan-design.md`.

### Entry Types
Three entry types supported via `entryType` field (default: `cycling`):
- **`cycling`** — full cycling workout form (Core Metrics, Fueling, Environment, Performance, Recovery, Reflection)
- **`rest`** — rest day logging (Recovery Metrics + Rest Day sections only); auto-expands Recovery Metrics on switch
- **`other`** — non-cycling activities like MFR/yoga/strength (Recovery Metrics + Activity sections; Recovery Metrics collapsed by default, no auto-expand on switch)

`goal`, `rpe`, `feel` are only required when `entryType === "cycling"` (enforced by `superRefine`). Switching entry types does not reset other fields — hidden fields retain their values but don't appear in markdown output.

Old drafts (pre-entryType) are migrated to `cycling` on restore in `use-form-persistence.ts`.

### Data Flow
1. User fills form → React Hook Form manages state
2. Zod schema validates input
3. LocalStorageWorkouts persists to browser storage
4. Markdown generated with DD.MM.YYYY date format and abbreviations (G, R, F, NP, TSS, rMSSD, etc.)

## Conventions

### Path Aliases
- `@/` → `client/src/`
- `@shared/` → `shared/`

### Workout Schema Fields
Always required: `entryType` (`cycling`/`rest`/`other`), `workoutDate`
Shared-optional: `dailyNotes` (free-form, rendered as bullets; visible on all entry types below the Entry Type selector)
Cycling-required (via `superRefine`): `goal`, `rpe` (1-10), `feel` (W/P/N/G/S)
Cycling-optional: `choIntakePre`, `choIntake`, `choIntakePost`, `temperature`, `humidity`, `normalizedPower`, `tss`, `avgHeartRate`, `hrv`, `rMSSD`, `rhr`, `trainerRoadRpe`, `trainerRoadLgt`, `whatWentWell`, `whatCouldBeImproved`, `description`
Rest-only: `weight` (positive number, kg). Rest entries also reuse `hrv`/`rMSSD`/`rhr`/`trainerRoadLgt`.
Other-only: `activityGoal` (e.g. "MFR", "Yoga"), `activityNotes` (free-form, rendered as bullets). Other entries also reuse `hrv`/`rMSSD`/`rhr`/`trainerRoadLgt` (not `weight`).

### Markdown Abbreviations
G=Goal (cycling) or Activity (other), R=RPE, F=Feel, Ci-Pre=Carbohydrate Intake Pre-Workout, Ci=Carbohydrate Intake During Ride, Ci-Post=Carbohydrate Intake Post-Workout, Temp=Temperature (°C), Hum=Humidity (%), NP=Normalized Power, TSS=Training Stress Score, Hr=Heart Rate, HRV=Heart Rate Variability, rMSSD=HRV Recovery Metric, RHR=Resting Heart Rate, TR-RPE=TrainerRoad RPE, TR-LGT=TrainerRoad Light, Weight (rest — written out in full)

### Markdown Output Per Entry Type
- **cycling**: `G` / `R` / `F` + optional metrics + WWW/WCBI/Planned blocks (current format, unchanged)
- **rest**: `Rest Day` marker + present-only recovery metrics and `Weight` + bulleted `dailyNotes`
- **other**: present-only recovery metrics (`HRV`/`rMSSD`/`RHR`/`TR-LGT`) + optional `G: <activity>` + bulleted `activityNotes`

## Environment Variables (Deployment Only)
```
AWS_REGION, AWS_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
AWS_CLOUDFRONT_DISTRIBUTION_ID (optional)
```
