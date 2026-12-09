import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { EnvironmentScan } from "@/components/ui/environment-scan";
import { scanEnvironment, type EnvironmentReading } from "@/lib/environment-scan";
import { scanErrorMessages, ScanError } from "@/lib/scan-errors";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

vi.mock("@/components/ui/camera-capture", async () => {
  const { ScanError: StubScanError } = await import("@/lib/scan-errors");
  return {
    CameraCapture: (props: { onCapture: (url: string) => void; onClose: () => void; onError: (e: Error) => void }) => (
      <div>
        <button onClick={() => props.onCapture("data:image/jpeg;base64,AAA")}>stub-capture</button>
        <button onClick={props.onClose}>stub-close</button>
        <button onClick={() => props.onError(new StubScanError("camera-denied", "NotAllowedError: Permission denied"))}>stub-error</button>
      </div>
    ),
  };
});

vi.mock("@/lib/environment-scan", async () => {
  const actual = await vi.importActual<typeof import("@/lib/environment-scan")>("@/lib/environment-scan");
  return { ...actual, scanEnvironment: vi.fn() };
});

const READING: EnvironmentReading = { temperature: 19, humidity: 29 };
let consoleError: MockInstance;
const IMAGE = "data:image/jpeg;base64,AAA";

function renderScan() {
  const onReading = vi.fn();
  const utils = render(<EnvironmentScan apiKey="sk-or-1" model="openai/gpt-5-nano" onReading={onReading} />);
  return { onReading, ...utils };
}

const scanButton = () => screen.getByRole("button", { name: "Scan thermometer" });
const startScan = () => fireEvent.click(scanButton());
const capture = () => fireEvent.click(screen.getByText("stub-capture"));

function deferredScan() {
  let resolve!: (reading: EnvironmentReading) => void;
  vi.mocked(scanEnvironment).mockImplementation(
    () => new Promise<EnvironmentReading>((res) => (resolve = res)),
  );
  return { resolve: (reading: EnvironmentReading) => act(async () => resolve(reading)) };
}

function abortAwareScan() {
  vi.mocked(scanEnvironment).mockImplementation(
    ({ signal }) =>
      new Promise<EnvironmentReading>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
  );
}

beforeEach(() => {
  toast.mockReset();
  vi.mocked(scanEnvironment).mockReset();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EnvironmentScan", () => {
  it("offline: shows the offline message and does not open the camera", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    renderScan();

    startScan();

    expect(toast).toHaveBeenCalledWith({
      title: "Scan failed",
      description: scanErrorMessages.offline,
      variant: "destructive",
    });
    expect(screen.queryByText("stub-capture")).toBeNull();
  });

  it("scan then capture calls scanEnvironment with key, model and image, then onReading and a success toast", async () => {
    vi.mocked(scanEnvironment).mockResolvedValue(READING);
    const { onReading } = renderScan();

    startScan();
    capture();

    await waitFor(() => expect(onReading).toHaveBeenCalledWith(READING));
    expect(scanEnvironment).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "sk-or-1",
        model: "openai/gpt-5-nano",
        imageDataUrl: IMAGE,
        signal: expect.any(AbortSignal),
      }),
    );
    expect(toast).toHaveBeenCalledWith({
      title: "Environment scanned",
      description: "Read 19.0 °C, 29 % — check the values",
    });
    await waitFor(() => expect(scanButton()).toBeEnabled());
  });

  it("camera error shows the error toast and returns to idle", () => {
    renderScan();
    startScan();

    fireEvent.click(screen.getByText("stub-error"));

    expect(toast).toHaveBeenCalledWith({
      title: "Scan failed",
      description: scanErrorMessages["camera-denied"],
      variant: "destructive",
    });
    expect(screen.queryByText("stub-error")).toBeNull();
    expect(scanButton()).toBeEnabled();
  });

  it("closing the camera returns to idle with no toast", () => {
    renderScan();
    startScan();

    fireEvent.click(screen.getByText("stub-close"));

    expect(screen.queryByText("stub-close")).toBeNull();
    expect(scanButton()).toBeEnabled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("scanEnvironment ScanError shows its message", async () => {
    vi.mocked(scanEnvironment).mockRejectedValue(new ScanError("invalid-key"));
    const { onReading } = renderScan();

    startScan();
    capture();

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: "Scan failed",
        description: scanErrorMessages["invalid-key"],
        variant: "destructive",
      }),
    );
    expect(onReading).not.toHaveBeenCalled();
    await waitFor(() => expect(scanButton()).toBeEnabled());
  });

  it("an unexpected error shows the provider-error message", async () => {
    vi.mocked(scanEnvironment).mockRejectedValue(new Error("boom"));
    renderScan();

    startScan();
    capture();

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: "Scan failed",
        description: scanErrorMessages["provider-error"],
        variant: "destructive",
      }),
    );
  });

  it("buttons are disabled and a second scan is ignored while reading", async () => {
    const pending = deferredScan();
    renderScan();

    startScan();
    capture();

    const reading = await screen.findByRole("button", { name: "Reading…" });
    expect(reading).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel scan" })).toBeEnabled();
    fireEvent.click(reading);
    expect(scanEnvironment).toHaveBeenCalledTimes(1);

    await pending.resolve(READING);
  });

  it("Cancel scan aborts the request, shows no toast and calls no onReading", async () => {
    abortAwareScan();
    const { onReading } = renderScan();
    startScan();
    capture();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel scan" }));

    const { signal } = vi.mocked(scanEnvironment).mock.calls[0][0];
    expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(scanButton()).toBeEnabled());
    expect(toast).not.toHaveBeenCalled();
    expect(onReading).not.toHaveBeenCalled();
  });

  it("unmounting during a scan aborts it and ignores the answer", async () => {
    const pending = deferredScan();
    const { onReading, unmount } = renderScan();
    startScan();
    capture();
    await screen.findByRole("button", { name: "Reading…" });

    unmount();
    await pending.resolve(READING);

    const { signal } = vi.mocked(scanEnvironment).mock.calls[0][0];
    expect(signal?.aborted).toBe(true);
    expect(onReading).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("EnvironmentScan failure logging", () => {
  const logged = () => consoleError.mock.calls.map((call) => call.join(" ")).join("\n");

  it("logs a camera error once with its code and detail", () => {
    renderScan();
    startScan();

    fireEvent.click(screen.getByText("stub-error"));

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(logged()).toContain("camera-denied");
    expect(logged()).toContain("NotAllowedError: Permission denied");
  });

  it("logs an unreadable answer once with its reason", async () => {
    vi.mocked(scanEnvironment).mockRejectedValue(
      new ScanError("unreadable", "no usable values (temperature=75, humidity=null)"),
    );
    renderScan();

    startScan();
    capture();

    await waitFor(() => expect(consoleError).toHaveBeenCalledTimes(1));
    expect(logged()).toContain("unreadable");
    expect(logged()).toContain("temperature=75");
  });

  it("logs an unexpected error once as provider-error with its description", async () => {
    vi.mocked(scanEnvironment).mockRejectedValue(new Error("boom"));
    renderScan();

    startScan();
    capture();

    await waitFor(() => expect(consoleError).toHaveBeenCalledTimes(1));
    expect(logged()).toContain("provider-error");
    expect(logged()).toContain("Error: boom");
  });

  it("logs an offline attempt", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    renderScan();

    startScan();

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(logged()).toContain("offline");
  });

  it("logs nothing on success, close or cancel", async () => {
    vi.mocked(scanEnvironment).mockResolvedValue(READING);
    const { onReading } = renderScan();
    startScan();
    capture();
    await waitFor(() => expect(onReading).toHaveBeenCalled());

    startScan();
    fireEvent.click(screen.getByText("stub-close"));

    abortAwareScan();
    startScan();
    capture();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel scan" }));
    await waitFor(() => expect(scanButton()).toBeEnabled());

    expect(consoleError).not.toHaveBeenCalled();
  });
});
