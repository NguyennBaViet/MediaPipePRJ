import { describe, expect, it } from "vitest";
import fixture from "./fixtures/hands-sample.json";
import {
  distance2D,
  mirrorAndScaleLandmark,
  normalizeHand,
  selectPrimaryHand,
  type RawHandInput,
} from "../src/tracking/normalize";

describe("normalize.ts - chuẩn hóa tọa độ và chọn bàn tay", () => {
  it("đảo trục ngang x' = 1 - x và quy đổi sang tọa độ pixel", () => {
    const point = mirrorAndScaleLandmark({ x: 0.25, y: 0.7, z: -0.02 }, 1280, 720);

    expect(point.x).toBeCloseTo(960, 5); // (1 - 0.25) * 1280
    expect(point.y).toBeCloseTo(504, 5); // 0.7 * 720
    expect(point.z).toBeCloseTo(-25.6, 5);
  });

  it("tính đúng handScale theo khoảng cách pixel giữa điểm 0 (cổ tay) và điểm 9 (gốc ngón giữa)", () => {
    const normalized = normalizeHand(fixture.nearHand as RawHandInput, 1280, 720, 0);
    expect(normalized).not.toBeNull();

    // Điểm 0: (0.25, 0.70) -> (960, 504); Điểm 9: (0.25, 0.50) -> (960, 360)
    // Khoảng cách pixel theo trục dọc = 504 - 360 = 144 px
    expect(normalized?.wrist.x).toBeCloseTo(960, 5);
    expect(normalized?.wrist.y).toBeCloseTo(504, 5);
    expect(normalized?.middleMcp.x).toBeCloseTo(960, 5);
    expect(normalized?.middleMcp.y).toBeCloseTo(360, 5);
    expect(normalized?.handScale).toBeCloseTo(144, 5);
  });

  it("tính đúng handScale trên khung hình chữ nhật khi cổ tay nghiêng chéo", () => {
    const hand: RawHandInput = {
      landmarks: Array.from({ length: 21 }, (_, idx) => {
        if (idx === 0) return { x: 0.5, y: 0.5, z: 0 };
        if (idx === 9) return { x: 0.4, y: 0.3, z: 0 };
        return { x: 0.5, y: 0.5, z: 0 };
      }),
    };

    const normalized = normalizeHand(hand, 1000, 500);
    expect(normalized).not.toBeNull();
    // dx = ((1 - 0.4) - (1 - 0.5)) * 1000 = 100 px; dy = (0.3 - 0.5) * 500 = -100 px
    expect(normalized?.handScale).toBeCloseTo(Math.hypot(100, 100), 5);
  });

  it("chọn bàn tay có handScale lớn nhất bất kể thứ tự trong mảng", () => {
    const nearHand = fixture.nearHand as RawHandInput;
    const farHand = fixture.farHand as RawHandInput;

    // nearHand đứng sau farHand
    const selected1 = selectPrimaryHand([farHand, nearHand], 1280, 720);
    expect(selected1).not.toBeNull();
    expect(selected1?.handIndex).toBe(1);
    expect(selected1?.handScale).toBeCloseTo(144, 5);
    expect(selected1?.cannedGesture?.categoryName).toBe("Open_Palm");
    expect(selected1?.handedness).toBe("Right");

    // nearHand đứng trước farHand
    const selected2 = selectPrimaryHand([nearHand, farHand], 1280, 720);
    expect(selected2).not.toBeNull();
    expect(selected2?.handIndex).toBe(0);
    expect(selected2?.handScale).toBeCloseTo(144, 5);
  });

  it("trả về null khi không có bàn tay hoặc dữ liệu thiếu điểm mốc / handScale = 0", () => {
    expect(selectPrimaryHand([], 1280, 720)).toBeNull();

    const incompleteHand: RawHandInput = {
      landmarks: [{ x: 0.5, y: 0.5, z: 0 }],
    };
    expect(normalizeHand(incompleteHand, 1280, 720)).toBeNull();

    const zeroScaleHand: RawHandInput = {
      landmarks: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 })),
    };
    expect(normalizeHand(zeroScaleHand, 1280, 720)).toBeNull();
    expect(selectPrimaryHand([zeroScaleHand], 1280, 720)).toBeNull();
  });

  it("bỏ qua bàn tay lỗi và vẫn chọn bàn tay hợp lệ còn lại", () => {
    const invalidHand: RawHandInput = {
      landmarks: Array.from({ length: 10 }, () => ({ x: 0.2, y: 0.2, z: 0 })),
    };
    const validHand = fixture.farHand as RawHandInput;

    const selected = selectPrimaryHand([invalidHand, validHand], 1280, 720);
    expect(selected).not.toBeNull();
    expect(selected?.handIndex).toBe(1);
    // farHand: điểm 0 (0.75, 0.60) -> y=432, điểm 9 (0.75, 0.52) -> y=374.4 => 57.6 px
    expect(selected?.handScale).toBeCloseTo(57.6, 5);
  });

  it("ném RangeError khi kích thước khung hình không hợp lệ", () => {
    expect(() => selectPrimaryHand([], 0, 720)).toThrow(RangeError);
    expect(() => selectPrimaryHand([], 1280, -10)).toThrow(RangeError);
  });

  it("distance2D tính đúng khoảng cách Euclid 2D", () => {
    expect(distance2D({ x: 3, y: 4 }, { x: 0, y: 0 })).toBe(5);
  });
});
