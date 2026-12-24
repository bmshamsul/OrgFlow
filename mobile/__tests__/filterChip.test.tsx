import { describe, expect, it } from "@jest/globals";

import { FILTER_CHIP_HIT_SLOP } from "../src/ui/controls";

describe("FilterChip touch area", () => {
  it("is at least 44dp tall with the 40dp chip plus its hit slop", () => {
    expect(40 + FILTER_CHIP_HIT_SLOP.top + FILTER_CHIP_HIT_SLOP.bottom).toBeGreaterThanOrEqual(44);
  });
});
