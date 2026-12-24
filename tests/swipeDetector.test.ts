import { describe, expect, it } from "vitest";
import swipeFixture from "./fixtures/swipe-sequences.json";
import {
  DEFAULT_SWIPE_PARAMS,
  SwipeDetector,
  type SwipeDirection,
} from "../src/gesture/swipeDetector";
import type { NormalizedHand, PixelPoint } from "../src/tracking/normalize";

function createNormalizedHandAt(
  wristX: number,
  wristY: number,
  handScale = 100,
): NormalizedHand {
  const wrist: PixelPoint = { x: wristX, y: wristY, z: 0 };
  const middleMcp: PixelPoint = { x: wristX, y: wristY - handScale, z: 0 };
  const landmarks: PixelPoint[] = Array.from({ length: 21 }, (_, idx) => {
    if (idx === 0) return wrist;
    if (idx === 9) return middleMcp;
    return { x: wristX, y: wristY - handScale * 0.5, z: 0 };
  });

  return {
    handIndex: 0,
    landmarks,
    wrist,
    middleMcp,
    handScale,
    handedness: "Right",
    handednessScore: 0.95,
    cannedGesture: null,
  };
}

function runSequence(
  points: readonly { t: number; x: number; y: number }[],
  handScale = swipeFixture.handScalePx,
): { directions: SwipeDirection[]; lastMotionStartMs: number | null } {
  const detector = new SwipeDetector();
  const directions: SwipeDirection[] = [];
  let lastMotionStartMs: number | null = null;

  for (const pt of points) {
    const res = detector.update(
      createNormalizedHandAt(pt.x, pt.y, handScale),
      pt.t,
      DEFAULT_SWIPE_PARAMS,
    );
    if (res.direction) {
      directions.push(res.direction);
      lastMotionStartMs = res.motionStartTimestampMs;
    }
  }

  return { directions, lastMotionStartMs };
}

describe("swipeDetector.ts - phát hiện cử chỉ vuốt ngang", () => {
  it("nhận diện vuốt sang phải -> NEXT và ghi nhận mốc bắt đầu cử động", () => {
    const result = runSequence(swipeFixture.swipeRight);

    expect(result.directions).toEqual(["NEXT"]);
    // Tốc độ giữa t=0 (400) và t=50 (415) = 0.15 / 0.05 = 3.0 >= 0.8 -> bắt đầu từ t=0
    expect(result.lastMotionStartMs).toBe(0);
  });

  it("nhận diện vuốt sang trái -> PREVIOUS", () => {
    const result = runSequence(swipeFixture.swipeLeft);

    expect(result.directions).toEqual(["PREVIOUS"]);
  });

  it("không phát lệnh khi bàn tay đứng yên (chỉ rung nhiễu nhẹ)", () => {
    const result = runSequence(swipeFixture.stationary);

    expect(result.directions).toEqual([]);
  });

  it("không phát lệnh khi vung tay lên xuống (vi phạm maxVerticalRatio)", () => {
    const result = runSequence(swipeFixture.verticalWave);

    expect(result.directions).toEqual([]);
  });

  it("không phát lệnh khi vuốt quá chậm (dưới swipeMinSpeed)", () => {
    const result = runSequence(swipeFixture.tooSlowSwipe);

    expect(result.directions).toEqual([]);
  });

  it("không phát lệnh giả khi bàn tay biến mất giữa chừng rồi xuất hiện lại ở vị trí khác", () => {
    const detector = new SwipeDetector();
    const detected: SwipeDirection[] = [];

    const frames: Array<{ t: number; x: number | null; y: number | null }> = [
      { t: 0, x: 350, y: 360 },
      { t: 50, x: 420, y: 360 },
      { t: 100, x: null, y: null }, // tay biến mất khỏi khung hình
      { t: 150, x: null, y: null },
      { t: 200, x: 760, y: 360 }, // tay xuất hiện lại ở bên phải
      { t: 250, x: 770, y: 360 },
    ];

    for (const frame of frames) {
      const hand =
        frame.x !== null && frame.y !== null
          ? createNormalizedHandAt(frame.x, frame.y, 100)
          : null;
      const res = detector.update(hand, frame.t, DEFAULT_SWIPE_PARAMS);
      if (res.direction) {
        detected.push(res.direction);
      }
    }

    expect(detected).toEqual([]);
  });

  it("hoạt động nhất quán khi đứng xa camera (handScale nhỏ = 50px) và đứng gần (handScale lớn = 160px)", () => {
    // Cùng quãng đường chuẩn hóa 3.0 * handScale trong 200ms (tốc độ = 15 handScale/s)
    const farFrames = [
      { t: 0, x: 300, y: 360 },
      { t: 100, x: 375, y: 362 },
      { t: 200, x: 450, y: 364 },
    ];
    const nearFrames = [
      { t: 0, x: 200, y: 360 },
      { t: 100, x: 440, y: 362 },
      { t: 200, x: 680, y: 364 },
    ];

    expect(runSequence(farFrames, 50).directions).toEqual(["NEXT"]);
    expect(runSequence(nearFrames, 160).directions).toEqual(["NEXT"]);
  });

  it("vẫn nhận được vuốt nhanh ngay sau khi đứng yên trong cửa sổ dài", () => {
    const detector = new SwipeDetector();
    const detected: SwipeDirection[] = [];

    // Đứng yên 350ms, sau đó mới vuốt nhanh trong 150ms (cửa sổ 600ms)
    const frames = [
      { t: 0, x: 400, y: 360 },
      { t: 150, x: 402, y: 360 },
      { t: 350, x: 404, y: 360 },
      { t: 400, x: 500, y: 360 },
      { t: 450, x: 610, y: 362 },
      { t: 500, x: 700, y: 364 },
    ];

    const params = { ...DEFAULT_SWIPE_PARAMS, swipeWindowMs: 600 };
    for (const frame of frames) {
      const res = detector.update(
        createNormalizedHandAt(frame.x, frame.y, 100),
        frame.t,
        params,
      );
      if (res.direction) {
        detected.push(res.direction);
      }
    }

    expect(detected).toEqual(["NEXT"]);
  });

  it("không kích hoạt lặp cùng một cú vuốt ở các khung hình tiếp theo", () => {
    const detector = new SwipeDetector();
    const detected: SwipeDirection[] = [];

    const frames = [
      ...swipeFixture.swipeRight,
      { t: 300, x: 755, y: 372 },
      { t: 350, x: 760, y: 372 },
    ];

    for (const frame of frames) {
      const res = detector.update(
        createNormalizedHandAt(frame.x, frame.y, 100),
        frame.t,
        DEFAULT_SWIPE_PARAMS,
      );
      if (res.direction) {
        detected.push(res.direction);
      }
    }

    expect(detected).toEqual(["NEXT"]);
  });

  it("chịu được mất khung hình thoáng qua ở ~10 FPS do nhòe chuyển động khi đang vuốt 1 tay", () => {
    const detector = new SwipeDetector();
    const detected: SwipeDirection[] = [];

    // Giả lập ~10 FPS (mỗi khung hình cách nhau 100ms), rớt 1 khung hình ở t=200ms
    const frames: Array<{ t: number; x: number | null; y: number | null }> = [
      { t: 0, x: 300, y: 360 },
      { t: 100, x: 450, y: 362 },
      { t: 200, x: null, y: null }, // mất dấu thoáng qua do motion blur
      { t: 300, x: 760, y: 366 }, // tay xuất hiện lại tiếp tục quỹ đạo vuốt (dx = 460 / 160 = 2.875)
    ];

    for (const frame of frames) {
      const hand =
        frame.x !== null && frame.y !== null
          ? createNormalizedHandAt(frame.x, frame.y, 160)
          : null;
      const res = detector.update(hand, frame.t, DEFAULT_SWIPE_PARAMS);
      if (res.direction) {
        detected.push(res.direction);
      }
    }

    expect(detected).toEqual(["NEXT"]);
  });

  it("không phát lệnh giả khi đổi đột ngột sang bàn tay thứ hai ở phía đối diện", () => {
    const detector = new SwipeDetector();
    const detected: SwipeDirection[] = [];

    // Tay trái đứng yên quanh x=320, sau đó tay phải ở x=920 tiến gần hơn khiến selectPrimaryHand đổi tay
    const frames = [
      { t: 0, x: 320, y: 360, scale: 160 },
      { t: 100, x: 322, y: 360, scale: 160 },
      { t: 200, x: 920, y: 350, scale: 185 },
      { t: 300, x: 922, y: 350, scale: 185 },
    ];

    for (const frame of frames) {
      const res = detector.update(
        createNormalizedHandAt(frame.x, frame.y, frame.scale),
        frame.t,
        DEFAULT_SWIPE_PARAMS,
      );
      if (res.direction) {
        detected.push(res.direction);
      }
    }

    expect(detected).toEqual([]);
  });

  it("nhận diện tốt cú vuốt nhanh tự nhiên (30-40 handScale/s) ở 25-30 FPS", () => {
    const detector = new SwipeDetector();
    const detected: SwipeDirection[] = [];

    // Giả lập ~25 FPS (40ms/frame), cú vuốt dứt khoát đạt ~35 handScale/s
    const frames = [
      { t: 0, x: 250, y: 360 },
      { t: 40, x: 380, y: 362 }, // bước 1.3 * handScale trong 40ms (~32.5 scale/s)
      { t: 80, x: 540, y: 365 }, // bước 1.6 * handScale trong 40ms (~40 scale/s) -> tổng 2.9 trong 80ms
    ];

    for (const frame of frames) {
      const res = detector.update(
        createNormalizedHandAt(frame.x, frame.y, 100),
        frame.t,
        DEFAULT_SWIPE_PARAMS,
      );
      if (res.direction) {
        detected.push(res.direction);
      }
    }

    expect(detected).toEqual(["NEXT"]);
  });
});
