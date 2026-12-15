import { describe, expect, it } from "vitest";

describe("Kiểm tra môi trường Vitest", () => {
  it("chạy được trong môi trường Node thuần", () => {
    expect(1 + 1).toBe(2);
    expect(typeof window).toBe("undefined");
  });
});
