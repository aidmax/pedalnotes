import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraCapture } from "@/components/ui/camera-capture";
import { captureFrame, openCamera } from "@/lib/capture-frame";
import { ScanError } from "@/lib/scan-errors";

vi.mock("@/lib/capture-frame");

function makeStream() {
  const listeners: Record<string, () => void> = {};
  const track = {
    stop: vi.fn(),
    addEventListener: vi.fn((type: string, callback: () => void) => {
      listeners[type] = callback;
    }),
    removeEventListener: vi.fn(),
  };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  return { stream, track, listeners };
}

async function renderCamera(stream: MediaStream) {
  vi.mocked(openCamera).mockResolvedValue(stream);
  const handlers = { onCapture: vi.fn(), onClose: vi.fn(), onError: vi.fn() };
  const utils = render(<CameraCapture {...handlers} />);
  await act(async () => {}); // let the stream attach
  const video = document.querySelector("video") as HTMLVideoElement;
  return { ...utils, ...handlers, video };
}

const shutter = () => screen.getByRole("button", { name: "Take photo" });

beforeEach(() => {
  vi.mocked(openCamera).mockReset();
  vi.mocked(captureFrame).mockReset();
});

afterEach(() => {
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("CameraCapture", () => {
  it("renders an autoplaying, inline, muted video", async () => {
    const { video } = await renderCamera(makeStream().stream);
    expect(video).toHaveAttribute("autoplay");
    expect(video).toHaveAttribute("playsinline");
    expect(video.muted).toBe(true);
  });

  it("shutter is disabled until the video is playing", async () => {
    const { video } = await renderCamera(makeStream().stream);
    expect(shutter()).toBeDisabled();
    fireEvent(video, new Event("playing"));
    expect(shutter()).toBeEnabled();
  });

  it("capturing reports the data URL and stops every track", async () => {
    vi.mocked(captureFrame).mockReturnValue("data:image/jpeg;base64,AAA");
    const { stream, track } = makeStream();
    const { video, onCapture, onError, onClose } = await renderCamera(stream);
    fireEvent(video, new Event("playing"));

    fireEvent.click(shutter());

    expect(captureFrame).toHaveBeenCalledWith(video);
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledWith("data:image/jpeg;base64,AAA");
    expect(track.stop).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("close stops tracks and calls onClose", async () => {
    const { stream, track } = makeStream();
    const { onClose, onCapture } = await renderCamera(stream);

    fireEvent.click(screen.getByRole("button", { name: "Close camera" }));

    expect(track.stop).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCapture).not.toHaveBeenCalled();
  });

  it("renders outside any surrounding form so collapsing a parent section cannot hide it", async () => {
    vi.mocked(openCamera).mockResolvedValue(makeStream().stream);
    const { container } = render(
      <form>
        <CameraCapture onCapture={vi.fn()} onClose={vi.fn()} onError={vi.fn()} />
      </form>,
    );
    await act(async () => {});

    const dialog = screen.getByRole("dialog", { name: "Camera" });
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.parentElement).toBe(document.body);
  });

  it("Escape closes the viewfinder and stops tracks", async () => {
    const { stream, track } = makeStream();
    const { onClose, onError } = await renderCamera(stream);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });

  it("moves focus into the dialog when it opens", async () => {
    await renderCamera(makeStream().stream);
    expect(screen.getByRole("dialog", { name: "Camera" })).toHaveFocus();
  });

  it("Tab from the last control wraps to the first, and Shift+Tab from the first wraps to the last", async () => {
    const { video } = await renderCamera(makeStream().stream);
    fireEvent(video, new Event("playing"));
    const close = screen.getByRole("button", { name: "Close camera" });
    const take = shutter();

    take.focus();
    expect(fireEvent.keyDown(take, { key: "Tab" })).toBe(false); // false = default prevented
    expect(close).toHaveFocus();

    expect(fireEvent.keyDown(close, { key: "Tab", shiftKey: true })).toBe(false);
    expect(take).toHaveFocus();
  });

  it("keeps focus on the close button when it is the only enabled control", async () => {
    await renderCamera(makeStream().stream); // shutter stays disabled until the video plays
    const close = screen.getByRole("button", { name: "Close camera" });
    close.focus();

    fireEvent.keyDown(close, { key: "Tab" });

    expect(close).toHaveFocus();
  });

  it("restores focus to the element that had it before the camera opened", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const { unmount } = await renderCamera(makeStream().stream);
    expect(trigger).not.toHaveFocus();

    unmount();

    expect(trigger).toHaveFocus();
    trigger.remove();
  });

  it("unmounting stops tracks without calling back", async () => {
    const { stream, track } = makeStream();
    const { unmount, onClose, onError, onCapture } = await renderCamera(stream);

    unmount();

    expect(track.stop).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it("a stream that resolves after unmount is stopped immediately", async () => {
    const { stream, track } = makeStream();
    let resolveCamera!: (value: MediaStream) => void;
    vi.mocked(openCamera).mockReturnValue(new Promise<MediaStream>((resolve) => (resolveCamera = resolve)));
    const handlers = { onCapture: vi.fn(), onClose: vi.fn(), onError: vi.fn() };
    const { unmount } = render(<CameraCapture {...handlers} />);

    unmount();
    await act(async () => resolveCamera(stream));

    expect(track.stop).toHaveBeenCalled();
    expect(handlers.onCapture).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it("openCamera rejection reports the ScanError and not onCapture", async () => {
    const error = new ScanError("camera-denied");
    vi.mocked(openCamera).mockRejectedValue(error);
    const handlers = { onCapture: vi.fn(), onClose: vi.fn(), onError: vi.fn() };

    render(<CameraCapture {...handlers} />);

    await waitFor(() => expect(handlers.onError).toHaveBeenCalledWith(error));
    expect(handlers.onCapture).not.toHaveBeenCalled();
  });

  it("a track ending reports camera-interrupted and stops tracks", async () => {
    const { stream, track, listeners } = makeStream();
    const { onError } = await renderCamera(stream);

    act(() => listeners.ended());

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "camera-interrupted" }));
    expect(track.stop).toHaveBeenCalled();
  });

  it("page becoming hidden reports camera-interrupted and stops tracks", async () => {
    const { stream, track } = makeStream();
    const { onError } = await renderCamera(stream);

    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "camera-interrupted" }));
    expect(track.stop).toHaveBeenCalled();
  });

  it("reports an interruption only once", async () => {
    const { stream, listeners } = makeStream();
    const { onError } = await renderCamera(stream);

    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => {
      listeners.ended();
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("explains why the camera was interrupted", async () => {
    const first = makeStream();
    const ended = await renderCamera(first.stream);
    act(() => first.listeners.ended());
    expect(ended.onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "camera-interrupted", detail: expect.stringContaining("track ended") }),
    );
    ended.unmount();

    const second = makeStream();
    const hidden = await renderCamera(second.stream);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(hidden.onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "camera-interrupted", detail: expect.stringContaining("hidden") }),
    );
  });

  it("wraps an unexpected openCamera rejection as camera-unavailable with its description", async () => {
    vi.mocked(openCamera).mockRejectedValue(new Error("weird failure"));
    const handlers = { onCapture: vi.fn(), onClose: vi.fn(), onError: vi.fn() };

    render(<CameraCapture {...handlers} />);

    await waitFor(() =>
      expect(handlers.onError).toHaveBeenCalledWith(
        expect.objectContaining({ code: "camera-unavailable", detail: "Error: weird failure" }),
      ),
    );
  });

  it("wraps an unexpected capture error as capture-failed with its description", async () => {
    vi.mocked(captureFrame).mockImplementation(() => {
      throw new Error("boom");
    });
    const { video, onError } = await renderCamera(makeStream().stream);
    fireEvent(video, new Event("playing"));

    fireEvent.click(shutter());

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "capture-failed", detail: "Error: boom" }));
  });

  it("capture failure reports capture-failed and still stops tracks", async () => {
    vi.mocked(captureFrame).mockImplementation(() => {
      throw new ScanError("capture-failed");
    });
    const { stream, track } = makeStream();
    const { video, onError, onCapture } = await renderCamera(stream);
    fireEvent(video, new Event("playing"));

    fireEvent.click(shutter());

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "capture-failed" }));
    expect(onCapture).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });
});
