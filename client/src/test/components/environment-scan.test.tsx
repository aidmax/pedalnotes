import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentScan } from "@/components/ui/environment-scan";
import { scanEnvironment, type EnvironmentReading } from "@/lib/environment-scan";
import { SCAN_ERROR_MESSAGES, ScanError } from "@/lib/scan-errors";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

vi.mock("@/components/ui/camera-capture", async () => {
  const { ScanError: StubScanError } = await import("@/lib/scan-errors");
  return {
    CameraCapture: (props: { onCapture: (url: string) => void; onClose: () => void; onError: (e: Error) => void }) => (
      <div>
        <button onClick={() => props.onCapture("data:image/jpeg;base64,AAA")}>stub-capture</button>
        <button onClick={props.onClose}>stub-close</button>
        <button onClick={() => props.onError(new StubScanError("camera-denied"))}>stub-error</button>
      </div>
    ),
  };
});

vi.mock("@/lib/environment-scan", async () => {
  const actual = await vi.importActual<typeof import("@/lib/environment-scan")>("@/lib/environment-scan");
  return { ...actual, scanEnvironment: vi.fn() };
});

const READING: EnvironmentReading = { temperature: 19, humidity: 29 };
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
      description: SCAN_ERROR_MESSAGES.offline,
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
      description: SCAN_ERROR_MESSAGES["camera-denied"],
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
        description: SCAN_ERROR_MESSAGES["invalid-key"],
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
        description: SCAN_ERROR_MESSAGES["provider-error"],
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
