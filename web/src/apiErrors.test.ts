import { describe, expect, it } from "vitest";

import { ApiError } from "./api";

describe("ApiError.text", () => {
  it("shows the sentence of a validation detail that names no field", () => {
    const error = new ApiError(400, "VALIDATION_ERROR", "Check the fields", [
      {
        field: "",
        code: "NO_CURRENCY",
        message: "Set the organization's currency before sending claims.",
      },
    ]);
    expect(error.text).toBe("Set the organization's currency before sending claims.");
  });

  it("keeps the general sentence when every detail belongs to a field", () => {
    const error = new ApiError(400, "VALIDATION_ERROR", "Check the fields", [
      { field: "title", code: "REQUIRED", message: "Required." },
    ]);
    expect(error.text).toBe("Some fields are not valid.");
  });
});
