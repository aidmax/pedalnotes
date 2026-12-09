import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import Home from "@/pages/home";
import type { Settings } from "@/hooks/use-settings";

vi.mock("@/components/ui/camera-capture", () => ({
  CameraCapture: ({ onCapture }: { onCapture: (dataUrl: string) => void }) => (
    <button type="button" onClick={() => onCapture("data:image/jpeg;base64,AAA")}>
      stub-capture
    </button>
  ),
}));

const fetchMock = vi.fn();
let consoleError: MockInstance;

const answer = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const reading = (temperature: number | null, humidity: number | null) =>
  answer(JSON.stringify({ temperature_c: temperature, humidity_percent: humidity }));

function seedSettings(data: Partial<Settings> = {}) {
  localStorage.setItem(
    "pedalnotes-settings",
    JSON.stringify({
      version: 1,
      data: {
        showTrainerRoadMetrics: false,
        photoScanEnabled: true,
        openRouterApiKey: "sk-or-test",
        scanModel: "anthropic/claude-haiku-5.5",
        ...data,
      },
    }),
  );
}

const scanButton = () => screen.queryByRole("button", { name: "Scan thermometer" });
const temperature = () => screen.getByRole("spinbutton", { name: /temperature/i }) as HTMLInputElement;
const humidity = () => screen.getByRole("spinbutton", { name: /humidity/i }) as HTMLInputElement;

function startScan() {
  fireEvent.click(scanButton()!);
  fireEvent.click(screen.getByText("stub-capture"));
}

function pendingFetch() {
  let resolve!: (response: Response) => void;
  fetchMock.mockImplementation(() => new Promise<Response>((res) => (resolve = res)));
  return { resolve: (response: Response) => act(async () => resolve(response)) };
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {}); // failed scans log a redacted line
});

afterEach(() => {
  vi.unstubAllGlobals();
  consoleError.mockRestore(); // not vi.restoreAllMocks(): it would also wipe the shared ResizeObserver mock
});

describe("Home environment photo scan", () => {
  it("scan button is hidden when photo scan is off or the key is empty", () => {
    seedSettings({ photoScanEnabled: false });
    const first = render(<Home />);
    expect(scanButton()).toBeNull();
    first.unmount();

    seedSettings({ photoScanEnabled: true, openRouterApiKey: "" });
    render(<Home />);
    expect(scanButton()).toBeNull();
  });

  it("a successful scan fills temperature and humidity and shows them in the Markdown preview", async () => {
    seedSettings();
    fetchMock.mockResolvedValue(reading(19.0, 29));
    render(<Home />);
    const preview = screen.getByText("Fill out the form to see your markdown preview here...");

    startScan();

    await waitFor(() => expect(temperature().value).toBe("19"));
    expect(humidity().value).toBe("29");
    const lines = preview.textContent?.split("\n");
    expect(lines).toContain("Temp: 19 °C");
    expect(lines).toContain("Hum: 29%");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a reading of 0 °C and 0 % fills both fields", async () => {
    seedSettings();
    fetchMock.mockResolvedValue(reading(0, 0));
    render(<Home />);
    const preview = screen.getByText("Fill out the form to see your markdown preview here...");

    startScan();

    await waitFor(() => expect(temperature().value).toBe("0"));
    expect(humidity().value).toBe("0");
    const lines = preview.textContent?.split("\n");
    expect(lines).toContain("Temp: 0 °C");
    expect(lines).toContain("Hum: 0%");
  });

  it("a partial reading fills only the readable field and leaves the other as typed", async () => {
    seedSettings();
    fetchMock.mockResolvedValue(reading(21.5, null));
    render(<Home />);
    fireEvent.change(humidity(), { target: { value: "55" } });

    startScan();

    await waitFor(() => expect(temperature().value).toBe("21.5"));
    expect(humidity().value).toBe("55");
  });

  it("a failed scan leaves typed values untouched", async () => {
    seedSettings();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 }));
    render(<Home />);
    fireEvent.change(temperature(), { target: { value: "18" } });

    startScan();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(scanButton()).toBeEnabled());
    expect(temperature().value).toBe("18");
    expect(humidity().value).toBe("");
    // One redacted log line for the failure, never the key.
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("invalid-key");
    expect(logged).toContain("401");
    expect(logged).not.toContain("sk-or-test");
  });

  it("Clear form during a scan discards the late answer", async () => {
    seedSettings();
    const pending = pendingFetch();
    render(<Home />);
    startScan();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await pending.resolve(reading(19, 29));

    expect(temperature().value).toBe("");
    expect(humidity().value).toBe("");
    expect(scanButton()).toBeEnabled();
  });

  it("switching entry type during a scan discards the late answer", async () => {
    seedSettings();
    const pending = pendingFetch();
    render(<Home />);
    startScan();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Rest" }));
    expect(scanButton()).toBeNull();
    await pending.resolve(reading(19, 29));
    fireEvent.click(screen.getByRole("button", { name: "Cycling" }));

    expect(temperature().value).toBe("");
    expect(humidity().value).toBe("");
  });

  it("nothing from the photo is persisted", async () => {
    seedSettings();
    fetchMock.mockResolvedValue(reading(19, 29));
    render(<Home />);

    startScan();
    await waitFor(() => expect(temperature().value).toBe("19"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700)); // draft debounce is 500 ms
    });

    expect(localStorage.getItem("pedalnotes-draft")).toContain('"temperature":19');
    for (let i = 0; i < localStorage.length; i++) {
      const value = localStorage.getItem(localStorage.key(i)!) ?? "";
      expect(value).not.toContain("data:image");
    }
  });
});
