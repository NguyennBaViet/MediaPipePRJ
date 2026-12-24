import { describe, expect, it } from "vitest";
import staticFixture from "./fixtures/static-gestures.json";
import handSampleFixture from "./fixtures/hands-sample.json";
import { normalizeHand, type RawHandInput } from "../src/tracking/normalize";
import {
  classifyStaticRuleBased,
  evaluateStaticGestures,
  formatStaticGestureLabelVi,
  mapMediaPipeStaticGesture,
} from "../src/gesture/staticRules";

describe("staticRules.ts - cử chỉ tĩnh theo quy tắc và đối chiếu MediaPipe", () => {
  it("nhận diện xòe tay (OPEN_PALM) khi cả 4 ngón trỏ-giữa-áp út-út đều duỗi", () => {
    const hand = normalizeHand(
      staticFixture.openPalmWithThumbTucked as RawHandInput,
      staticFixture.frameWidth,
      staticFixture.frameHeight,
    );

    const result = classifyStaticRuleBased(hand);
    expect(result.gesture).toBe("OPEN_PALM");
    expect(result.extendedCount).toBe(4);
    expect(result.fingers).toEqual({
      index: true,
      middle: true,
      ring: true,
      pinky: true,
    });
  });

  it("nhận diện nắm tay (CLOSED_FIST) khi không có ngón nào trong 4 ngón duỗi (bỏ qua ngón cái)", () => {
    const hand = normalizeHand(
      staticFixture.closedFistWithThumbOut as RawHandInput,
      staticFixture.frameWidth,
      staticFixture.frameHeight,
    );

    const result = classifyStaticRuleBased(hand);
    expect(result.gesture).toBe("CLOSED_FIST");
    expect(result.extendedCount).toBe(0);
    expect(result.fingers).toEqual({
      index: false,
      middle: false,
      ring: false,
      pinky: false,
    });
  });

  it("trả về NONE với các cử chỉ trung gian (1 hoặc 2 ngón duỗi)", () => {
    const pointing = normalizeHand(
      staticFixture.pointingIndexOnly as RawHandInput,
      staticFixture.frameWidth,
      staticFixture.frameHeight,
    );
    const pointingResult = classifyStaticRuleBased(pointing);
    expect(pointingResult.gesture).toBe("NONE");
    expect(pointingResult.extendedCount).toBe(1);
    expect(pointingResult.fingers.index).toBe(true);
    expect(pointingResult.fingers.middle).toBe(false);

    const victory = normalizeHand(
      staticFixture.victoryTwoFingers as RawHandInput,
      staticFixture.frameWidth,
      staticFixture.frameHeight,
    );
    const victoryResult = classifyStaticRuleBased(victory);
    expect(victoryResult.gesture).toBe("NONE");
    expect(victoryResult.extendedCount).toBe(2);
    expect(victoryResult.fingers.index).toBe(true);
    expect(victoryResult.fingers.middle).toBe(true);
    expect(victoryResult.fingers.ring).toBe(false);
    expect(victoryResult.fingers.pinky).toBe(false);
  });

  it("nhận diện nhất quán ở cả bàn tay gần (handScale lớn) và xa (handScale nhỏ)", () => {
    const nearOpen = normalizeHand(
      handSampleFixture.nearHand as RawHandInput,
      handSampleFixture.frameWidth,
      handSampleFixture.frameHeight,
    );
    const farFist = normalizeHand(
      handSampleFixture.farHand as RawHandInput,
      handSampleFixture.frameWidth,
      handSampleFixture.frameHeight,
    );

    expect(classifyStaticRuleBased(nearOpen).gesture).toBe("OPEN_PALM");
    expect(classifyStaticRuleBased(farFist).gesture).toBe("CLOSED_FIST");
  });

  it("đối chiếu song song rule-based và nhãn có sẵn của MediaPipe trên cùng khung hình", () => {
    const hand = normalizeHand(
      staticFixture.openPalmWithThumbTucked as RawHandInput,
      staticFixture.frameWidth,
      staticFixture.frameHeight,
    );

    const comparison = evaluateStaticGestures(hand, 0.5);
    expect(comparison.ruleBased.gesture).toBe("OPEN_PALM");
    expect(comparison.mediaPipe.gesture).toBe("OPEN_PALM");
    expect(comparison.mediaPipe.rawCategory).toBe("Open_Palm");
    expect(comparison.mediaPipe.score).toBeCloseTo(0.92, 5);

    // Nếu tăng ngưỡng tin cậy lên cao hơn score thực tế (0.95 > 0.92), nhãn MediaPipe thành NONE
    const strictMediaPipe = mapMediaPipeStaticGesture(hand, 0.95);
    expect(strictMediaPipe.gesture).toBe("NONE");
    expect(strictMediaPipe.rawCategory).toBe("Open_Palm");
  });

  it("chỉ quy đổi Open_Palm và Closed_Fist từ MediaPipe; các nhãn khác về NONE", () => {
    const victory = normalizeHand(
      staticFixture.victoryTwoFingers as RawHandInput,
      staticFixture.frameWidth,
      staticFixture.frameHeight,
    );

    const comparison = evaluateStaticGestures(victory, 0.5);
    expect(comparison.ruleBased.gesture).toBe("NONE");
    expect(comparison.mediaPipe.gesture).toBe("NONE");
    expect(comparison.mediaPipe.rawCategory).toBe("Victory");
  });

  it("xử lý an toàn khi không có bàn tay (null)", () => {
    const comparison = evaluateStaticGestures(null, 0.5);
    expect(comparison.ruleBased.gesture).toBe("NONE");
    expect(comparison.ruleBased.extendedCount).toBe(0);
    expect(comparison.mediaPipe.gesture).toBe("NONE");
    expect(comparison.mediaPipe.rawCategory).toBeNull();
    expect(comparison.mediaPipe.score).toBeNull();
  });

  it("formatStaticGestureLabelVi trả về nhãn tiếng Việt đúng", () => {
    expect(formatStaticGestureLabelVi("OPEN_PALM")).toBe("Xòe tay");
    expect(formatStaticGestureLabelVi("CLOSED_FIST")).toBe("Nắm tay");
    expect(formatStaticGestureLabelVi("NONE")).toBe("Trung gian / Không rõ");
  });
});
