import { afterEach, describe, expect, it, vi } from "vitest";
import { JPEG_QUALITY, MAX_EDGE, captureFrame, mapCameraError, openCamera, scaledSize } from "@/lib/capture-frame";
import { ScanError } from "@/lib/scan-errors";

function fakeCanvas(overrides: Partial<{ context: unknown; dataUrl: string | (() => string) }> = {}) {
  const drawImage = vi.fn();
  const dataUrl = overrides.dataUrl ?? "data:image/jpeg;base64,XYZ";
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ("context" in overrides ? overrides.context : { drawImage })),
    toDataURL: vi.fn(typeof dataUrl === "function" ? dataUrl : () => dataUrl),
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, raw: canvas, drawImage };
}

const video = (videoWidth: number, videoHeight: number) => ({ videoWidth, videoHeight }) as HTMLVideoElement;

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, "mediaDevices", { value, configurable: true });
}

afterEach(() => {
  setMediaDevices(undefined);
});

describe("scaledSize", () => {
  it("scales a landscape frame so the long edge is the maximum", () => {
    expect(scaledSize(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
  });

  it("scales a portrait frame so the long edge is the maximum", () => {
    expect(scaledSize(1080, 1920, 1280)).toEqual({ width: 720, height: 1280 });
  });

  it("leaves a frame that is already small enough unchanged", () => {
    expect(scaledSize(800, 600, 1280)).toEqual({ width: 800, height: 600 });
  });
});

describe("captureFrame", () => {
  it("draws the frame at the scaled size and returns the JPEG data URL", () => {
    const { canvas, raw, drawImage } = fakeCanvas();
    const source = video(4000, 3000);

    const result = captureFrame(source, () => canvas);

    expect(MAX_EDGE).toBe(1280);
    expect(JPEG_QUALITY).toBe(0.85);
    expect(raw.width).toBe(1280);
    expect(raw.height).toBe(960);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(source, 0, 0, 1280, 960);
    expect(raw.toDataURL).toHaveBeenCalledWith("image/jpeg", 0.85);
    expect(result).toBe("data:image/jpeg;base64,XYZ");
  });

  it("throws capture-failed when the video has no frame yet", () => {
    const { canvas } = fakeCanvas();
    expect(() => captureFrame(video(0, 0), () => canvas)).toThrowError(
      expect.objectContaining({ name: "ScanError", code: "capture-failed" }),
    );
  });

  it("throws capture-failed when there is no 2D context", () => {
    const { canvas } = fakeCanvas({ context: null });
    expect(() => captureFrame(video(4000, 3000), () => canvas)).toThrowError(
      expect.objectContaining({ code: "capture-failed" }),
    );
  });

  it("throws capture-failed when encoding throws or yields no image", () => {
    const throwing = fakeCanvas({
      dataUrl: () => {
        throw new Error("tainted");
      },
    });
    expect(() => captureFrame(video(4000, 3000), () => throwing.canvas)).toThrowError(
      expect.objectContaining({ code: "capture-failed" }),
    );

    const empty = fakeCanvas({ dataUrl: "data:," });
    expect(() => captureFrame(video(4000, 3000), () => empty.canvas)).toThrowError(
      expect.objectContaining({ code: "capture-failed" }),
    );
  });
});

describe("mapCameraError", () => {
  it.each([
    ["NotAllowedError", "camera-denied"],
    ["NotFoundError", "camera-not-found"],
    ["NotReadableError", "camera-busy"],
    ["SomethingElseError", "camera-unavailable"],
  ])("maps %s to %s", (name, code) => {
    const mapped = mapCameraError(new DOMException("x", name));
    expect(mapped).toBeInstanceOf(ScanError);
    expect(mapped.code).toBe(code);
  });

  it("maps a non-DOMException to camera-unavailable", () => {
    expect(mapCameraError("boom").code).toBe("camera-unavailable");
  });
});

describe("openCamera", () => {
  it("rejects with camera-unavailable when mediaDevices is missing", async () => {
    setMediaDevices(undefined);
    await expect(openCamera()).rejects.toMatchObject({ code: "camera-unavailable" });
  });

  it("asks for the rear camera at up to 1080p with no audio and resolves the stream", async () => {
    const stream = { id: "stream" } as unknown as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    setMediaDevices({ getUserMedia });

    await expect(openCamera()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  });

  it("maps a rejected getUserMedia through mapCameraError", async () => {
    setMediaDevices({ getUserMedia: vi.fn().mockRejectedValue(new DOMException("no", "NotAllowedError")) });
    await expect(openCamera()).rejects.toMatchObject({ name: "ScanError", code: "camera-denied" });
  });
});

describe("diagnostic detail", () => {
  const detailOf = (run: () => unknown): string | undefined => {
    try {
      run();
    } catch (error) {
      return (error as ScanError).detail;
    }
    return undefined;
  };

  it("describes why a capture failed", () => {
    expect(detailOf(() => captureFrame(video(0, 0), () => fakeCanvas().canvas))).toContain("no frame");
    expect(detailOf(() => captureFrame(video(4000, 3000), () => fakeCanvas({ context: null }).canvas))).toContain(
      "2D context",
    );
    expect(detailOf(() => captureFrame(video(4000, 3000), () => fakeCanvas({ dataUrl: "data:," }).canvas))).toContain(
      "encode",
    );
  });

  it("keeps the original camera error name and message", () => {
    expect(mapCameraError(new DOMException("Permission denied", "NotAllowedError")).detail).toBe(
      "NotAllowedError: Permission denied",
    );
    expect(mapCameraError(new DOMException("too strict", "OverconstrainedError")).detail).toContain(
      "OverconstrainedError",
    );
    expect(mapCameraError("boom").detail).toBe("boom");
  });

  it("explains a missing mediaDevices", async () => {
    setMediaDevices(undefined);
    await expect(openCamera()).rejects.toMatchObject({ detail: expect.stringContaining("mediaDevices") });
  });
});
