import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsPanel } from "@/components/ui/settings-panel";
import type { Settings } from "@/hooks/use-settings";
import { DEFAULT_SCAN_MODEL, SCAN_MODELS } from "@/lib/scan-models";

const base: Settings = {
  showTrainerRoadMetrics: false,
  photoScanEnabled: false,
  openRouterApiKey: "",
  scanModel: DEFAULT_SCAN_MODEL,
};

function renderPanel(overrides: Partial<Settings> = {}) {
  const onSettingChange = vi.fn();
  render(
    <SettingsPanel
      open
      onOpenChange={() => {}}
      settings={{ ...base, ...overrides }}
      onSettingChange={onSettingChange}
    />,
  );
  return onSettingChange;
}

const DISCLOSURE =
  "The photo is sent to OpenRouter and the model provider to be read. PedalNotes does not store it. Your API key is kept in this browser's localStorage in plain text, so use a key with a small credit limit.";

describe("SettingsPanel", () => {
  it("TrainerRoad switch still reports showTrainerRoadMetrics", () => {
    const onSettingChange = renderPanel();
    fireEvent.click(screen.getByRole("switch", { name: "Show TrainerRoad metrics" }));
    expect(onSettingChange).toHaveBeenCalledWith("showTrainerRoadMetrics", true);
  });

  it("hides key and model fields while photo scan is off", () => {
    renderPanel({ photoScanEnabled: false });
    expect(screen.queryByLabelText("OpenRouter API key")).toBeNull();
    expect(screen.queryByLabelText("Scan model")).toBeNull();
  });

  it("toggling the photo scan switch reports photoScanEnabled", () => {
    const onSettingChange = renderPanel({ photoScanEnabled: false });
    fireEvent.click(screen.getByRole("switch", { name: "Scan environment from photo" }));
    expect(onSettingChange).toHaveBeenCalledWith("photoScanEnabled", true);
  });

  it("shows a password-type key field and the disclosure when on", () => {
    renderPanel({ photoScanEnabled: true });
    expect(screen.getByLabelText("OpenRouter API key")).toHaveAttribute("type", "password");
    expect(screen.getByText(DISCLOSURE)).toBeInTheDocument();
  });

  it("trims whitespace from a pasted key", () => {
    const onSettingChange = renderPanel({ photoScanEnabled: true });
    fireEvent.change(screen.getByLabelText("OpenRouter API key"), { target: { value: "  sk-or-abc \n" } });
    expect(onSettingChange).toHaveBeenCalledWith("openRouterApiKey", "sk-or-abc");
  });

  it("model dropdown lists the five models and Custom…", () => {
    renderPanel({ photoScanEnabled: true });
    const select = screen.getByLabelText("Scan model") as HTMLSelectElement;
    const options = Array.from(select.options);
    expect(options.map((o) => o.value)).toEqual([...SCAN_MODELS.map((m) => m.id), "__custom__"]);
    expect(SCAN_MODELS).toHaveLength(5);
    expect(options[options.length - 1].textContent).toBe("Custom…");
    expect(select.value).toBe(DEFAULT_SCAN_MODEL);
  });

  it("choosing a listed model reports its id", () => {
    const onSettingChange = renderPanel({ photoScanEnabled: true });
    fireEvent.change(screen.getByLabelText("Scan model"), { target: { value: "openai/gpt-5-nano" } });
    expect(onSettingChange).toHaveBeenCalledWith("scanModel", "openai/gpt-5-nano");
  });

  it("choosing Custom… reveals a Custom model ID field and typing reports scanModel", () => {
    const onSettingChange = renderPanel({ photoScanEnabled: true });
    expect(screen.queryByLabelText("Custom model ID")).toBeNull();

    fireEvent.change(screen.getByLabelText("Scan model"), { target: { value: "__custom__" } });
    expect(onSettingChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Custom model ID"), { target: { value: "acme/vision-1" } });
    expect(onSettingChange).toHaveBeenCalledWith("scanModel", "acme/vision-1");
  });

  it("scrolls within the viewport when its content is taller than the screen", () => {
    // jsdom has no layout, so this guards the classes that make a tall dialog scrollable on a small phone.
    renderPanel({ photoScanEnabled: true });
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("max-h-");
    expect(dialog.className).toContain("overflow-y-auto");
  });

  it("a stored model outside the list shows as Custom… with its id in the field", () => {
    renderPanel({ photoScanEnabled: true, scanModel: "acme/vision-1" });
    expect((screen.getByLabelText("Scan model") as HTMLSelectElement).value).toBe("__custom__");
    expect((screen.getByLabelText("Custom model ID") as HTMLInputElement).value).toBe("acme/vision-1");
  });
});
