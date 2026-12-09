import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Settings } from "@/hooks/use-settings";
import { SCAN_MODELS } from "@/lib/scan-models";

const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

const CUSTOM_MODEL_VALUE = "__custom__";

const FIELD_CLASS =
  "w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white";

interface SettingsPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Settings;
  onSettingChange: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

interface SettingSwitchProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

function SettingSwitch({ label, description, checked, onChange }: SettingSwitchProps) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-gray-900 dark:text-white">{label}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-brand-blue" : "bg-gray-300 dark:bg-gray-600"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsPanel({
  open,
  onOpenChange,
  settings,
  onSettingChange,
}: SettingsPanelProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [customSelected, setCustomSelected] = useState(
    () => !SCAN_MODELS.some((m) => m.id === settings.scanModel),
  );

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const getFocusable = () =>
      dialogRef.current
        ? Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        : [];

    getFocusable()[0]?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onOpenChange(false);
        return;
      }
      if (e.key !== "Tab") return;

      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, onOpenChange]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => onOpenChange(false)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-panel-title"
        className="w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id="settings-panel-title" className="text-lg font-semibold text-gray-900 dark:text-white">
            Settings
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close settings"
            className="p-1 rounded-md text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-white dark:hover:bg-gray-700 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-5">
          <SettingSwitch
            label="Show TrainerRoad metrics"
            description="Show TR-RPE and TR-LGT fields on the form and in generated markdown."
            checked={settings.showTrainerRoadMetrics}
            onChange={(value) => onSettingChange("showTrainerRoadMetrics", value)}
          />

          <SettingSwitch
            label="Scan environment from photo"
            description="Fill temperature and humidity by taking a photo of your thermometer."
            checked={settings.photoScanEnabled}
            onChange={(value) => onSettingChange("photoScanEnabled", value)}
          />

          {settings.photoScanEnabled && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="openrouter-api-key"
                  className="block text-sm font-medium text-gray-900 dark:text-white mb-1"
                >
                  OpenRouter API key
                </label>
                <input
                  id="openrouter-api-key"
                  type="password"
                  autoComplete="off"
                  value={settings.openRouterApiKey}
                  onChange={(e) => onSettingChange("openRouterApiKey", e.target.value.trim())}
                  className={FIELD_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="scan-model"
                  className="block text-sm font-medium text-gray-900 dark:text-white mb-1"
                >
                  Scan model
                </label>
                <select
                  id="scan-model"
                  value={customSelected ? CUSTOM_MODEL_VALUE : settings.scanModel}
                  onChange={(e) => {
                    if (e.target.value === CUSTOM_MODEL_VALUE) {
                      setCustomSelected(true);
                    } else {
                      setCustomSelected(false);
                      onSettingChange("scanModel", e.target.value);
                    }
                  }}
                  className={FIELD_CLASS}
                >
                  {SCAN_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                  <option value={CUSTOM_MODEL_VALUE}>Custom…</option>
                </select>
              </div>

              {customSelected && (
                <div>
                  <label
                    htmlFor="custom-scan-model"
                    className="block text-sm font-medium text-gray-900 dark:text-white mb-1"
                  >
                    Custom model ID
                  </label>
                  <input
                    id="custom-scan-model"
                    type="text"
                    autoComplete="off"
                    placeholder="provider/model-name"
                    value={settings.scanModel}
                    onChange={(e) => onSettingChange("scanModel", e.target.value)}
                    className={FIELD_CLASS}
                  />
                </div>
              )}

              <p className="text-xs text-gray-500 dark:text-gray-400">
                The photo is sent to OpenRouter and the model provider to be read. PedalNotes does not store it. Your API key is kept in this browser's localStorage in plain text, so use a key with a small credit limit.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
