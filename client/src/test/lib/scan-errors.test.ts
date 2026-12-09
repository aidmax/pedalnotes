import { describe, expect, it } from "vitest";
import { ScanError, describeError, scanErrorMessages } from "@/lib/scan-errors";

describe("ScanError", () => {
  it("shows the fixed user-facing message and keeps the diagnostic detail separate", () => {
    const error = new ScanError("invalid-key", "HTTP 401 - bad key");
    expect(error.code).toBe("invalid-key");
    expect(error.message).toBe(scanErrorMessages["invalid-key"]);
    expect(error.message).not.toContain("HTTP 401");
    expect(error.detail).toBe("HTTP 401 - bad key");
  });

  it("has no detail unless one is given", () => {
    expect(new ScanError("offline").detail).toBeUndefined();
  });
});

describe("describeError", () => {
  it("names the error and its message", () => {
    expect(describeError(new DOMException("Permission denied", "NotAllowedError"))).toBe(
      "NotAllowedError: Permission denied",
    );
    expect(describeError(new TypeError("Failed to fetch"))).toBe("TypeError: Failed to fetch");
  });

  it("falls back to a string for non-errors", () => {
    expect(describeError("boom")).toBe("boom");
    expect(describeError(undefined)).toBe("undefined");
  });
});
