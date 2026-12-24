import { describe, expect, it } from "vitest";
import staticFixture from "./fixtures/static-gestures.json";
import {
  DEFAULT_GESTURE_PARAMS,
  normalizeGestureParams,
} from "../src/gesture/params";
import {
  GestureEngine,
  GestureStateMachine,
  type GestureEvent,
} from "../src/gesture/stateMachine";
import type { RawHandInput, RawLandmark } from "../src/tracking/normalize";

function cloneHandAtOffset(
  baseHand: RawHandInput,
  offsetXNorm: number,
  offsetYNorm = 0,
): RawHandInput {
  return {
    ...baseHand,
    landmarks: baseHand.landmarks.map(
      (lm): RawLandmark => ({
        ...lm,
        x: lm.x + offsetXNorm,
        y: lm.y + offsetYNorm,
      }),
    ),
  };
}

describe("params.ts - kiểm tra chuẩn hóa và ràng buộc tham số", () => {
  it("giữ đúng các giá trị khởi đầu của đặc tả", () => {
    expect(DEFAULT_GESTURE_PARAMS).toEqual({
      holdMs: 300,
      cooldownMs: 1000,
      swipeWindowMs: 400,
      swipeMinDist: 2.5,
      swipeMinSpeed: 5.0,
      maxVerticalRatio: 0.5,
      autoLockMs: 5000,
      minConfidence: 0.5,
      motionStartSpeed: 0.8,
    });
  });

  it("giới hạn tham số nằm trong dải hợp lệ và hỗ trợ tắt autoLockMs", () => {
    const clamped = normalizeGestureParams({
      holdMs: 50,
      cooldownMs: 5000,
      swipeMinDist: 10,
      autoLockMs: null,
      minConfidence: 0.1,
    });

    expect(clamped.holdMs).toBe(150);
    expect(clamped.cooldownMs).toBe(1500);
    expect(clamped.swipeMinDist).toBe(4.0);
    expect(clamped.autoLockMs).toBeNull();
    expect(clamped.minConfidence).toBe(0.3);
  });
});

describe("GestureStateMachine - chuyển trạng thái LOCKED <-> ARMED, cooldown và autoLock", () => {
  it("khởi đầu ở trạng thái LOCKED và bỏ qua cử chỉ vuốt khi đang LOCKED", () => {
    const sm = new GestureStateMachine("LOCKED");
    expect(sm.getState()).toBe("LOCKED");

    const res = sm.step(
      {
        timestampMs: 100,
        staticGesture: "NONE",
        swipeDirection: "NEXT",
        swipeMotionStartMs: 20,
        staticMotionStartMs: null,
      },
      DEFAULT_GESTURE_PARAMS,
    );

    expect(res.state).toBe("LOCKED");
    expect(res.events).toEqual([]);
  });

  it("xòe tay giữ đủ holdMs chuyển từ LOCKED -> ARMED và phát ARM", () => {
    const sm = new GestureStateMachine("LOCKED");

    // Bắt đầu xòe tay ở t=0, chưa đủ 300ms ở t=200
    const r1 = sm.step({
      timestampMs: 0,
      staticGesture: "OPEN_PALM",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: 0,
    });
    expect(r1.state).toBe("LOCKED");
    expect(r1.events).toEqual([]);

    const r2 = sm.step({
      timestampMs: 200,
      staticGesture: "OPEN_PALM",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: 0,
    });
    expect(r2.state).toBe("LOCKED");
    expect(r2.holdProgress).toBeCloseTo(200 / 300, 3);

    // Đạt đủ holdMs = 300ms
    const r3 = sm.step({
      timestampMs: 300,
      staticGesture: "OPEN_PALM",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: 0,
    });
    expect(r3.state).toBe("ARMED");
    expect(r3.events.map((e) => e.command)).toEqual(["ARM"]);
  });

  it("reset bộ đếm holdMs nếu bỏ xòe tay giữa chừng trước khi đủ 300ms", () => {
    const sm = new GestureStateMachine("LOCKED");

    sm.step({
      timestampMs: 0,
      staticGesture: "OPEN_PALM",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: null,
    });
    sm.step({
      timestampMs: 250,
      staticGesture: "NONE", // ngắt giữa chừng
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: null,
    });

    const r3 = sm.step({
      timestampMs: 350,
      staticGesture: "OPEN_PALM",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: null,
    });

    expect(r3.state).toBe("LOCKED");
    expect(r3.events).toEqual([]);
  });

  it("chặn hai lần vuốt sát nhau nằm trong cooldownMs và cho phép lại sau khi hết cooldown", () => {
    const sm = new GestureStateMachine("ARMED");
    const params = { ...DEFAULT_GESTURE_PARAMS, cooldownMs: 1000, autoLockMs: null };

    // Lần vuốt 1 tại t=500 -> phát NEXT
    const s1 = sm.step(
      {
        timestampMs: 500,
        staticGesture: "NONE",
        swipeDirection: "NEXT",
        swipeMotionStartMs: 350,
        staticMotionStartMs: null,
      },
      params,
    );
    expect(s1.events.map((e) => e.command)).toEqual(["NEXT"]);
    expect(s1.cooldownRemainingMs).toBe(1000);

    // Lần vuốt 2 sát nhau tại t=900 (< 1500) -> bị chặn
    const s2 = sm.step(
      {
        timestampMs: 900,
        staticGesture: "NONE",
        swipeDirection: "PREVIOUS",
        swipeMotionStartMs: 800,
        staticMotionStartMs: null,
      },
      params,
    );
    expect(s2.events).toEqual([]);
    expect(s2.cooldownRemainingMs).toBe(600);

    // Lần vuốt 3 tại t=1550 (>= 1500) -> phát PREVIOUS
    const s3 = sm.step(
      {
        timestampMs: 1550,
        staticGesture: "NONE",
        swipeDirection: "PREVIOUS",
        swipeMotionStartMs: 1400,
        staticMotionStartMs: null,
      },
      params,
    );
    expect(s3.events.map((e) => e.command)).toEqual(["PREVIOUS"]);
  });

  it("nắm tay giữ đủ holdMs khi ARMED sẽ chuyển về LOCKED và phát LOCK", () => {
    const sm = new GestureStateMachine("ARMED");

    sm.step({
      timestampMs: 100,
      staticGesture: "CLOSED_FIST",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: 100,
    });
    const res = sm.step({
      timestampMs: 420,
      staticGesture: "CLOSED_FIST",
      swipeDirection: null,
      swipeMotionStartMs: null,
      staticMotionStartMs: 100,
    });

    expect(res.state).toBe("LOCKED");
    expect(res.events.map((e) => e.command)).toEqual(["LOCK"]);
  });

  it("tự động khóa về LOCKED khi không có lệnh quá autoLockMs và reset đồng hồ khi có lệnh", () => {
    const sm = new GestureStateMachine("ARMED");
    const params = { ...DEFAULT_GESTURE_PARAMS, autoLockMs: 5000 };

    // Khởi tạo mốc hoạt động ở t=0
    sm.step(
      {
        timestampMs: 0,
        staticGesture: "NONE",
        swipeDirection: null,
        swipeMotionStartMs: null,
        staticMotionStartMs: null,
      },
      params,
    );

    // Có lệnh NEXT ở t=3000 -> đồng hồ autoLock reset về 3000
    const mid = sm.step(
      {
        timestampMs: 3000,
        staticGesture: "NONE",
        swipeDirection: "NEXT",
        swipeMotionStartMs: 2800,
        staticMotionStartMs: null,
      },
      params,
    );
    expect(mid.state).toBe("ARMED");
    expect(mid.events.map((e) => e.command)).toEqual(["NEXT"]);

    // Ở t=6000 (chỉ mới 3000ms sau lệnh cuối) -> vẫn ARMED
    const stillArmed = sm.step(
      {
        timestampMs: 6000,
        staticGesture: "NONE",
        swipeDirection: null,
        swipeMotionStartMs: null,
        staticMotionStartMs: null,
      },
      params,
    );
    expect(stillArmed.state).toBe("ARMED");

    // Ở t=8050 (>= 3000 + 5000) -> tự động về LOCKED và phát LOCK (AUTO_LOCK)
    const locked = sm.step(
      {
        timestampMs: 8050,
        staticGesture: "NONE",
        swipeDirection: null,
        swipeMotionStartMs: null,
        staticMotionStartMs: null,
      },
      params,
    );
    expect(locked.state).toBe("LOCKED");
    expect(locked.events).toHaveLength(1);
    expect(locked.events[0]?.command).toBe("LOCK");
    expect(locked.events[0]?.source).toBe("AUTO_LOCK");
  });
});

describe("GestureEngine - chạy đầu cuối từ điểm mốc thô JSON", () => {
  it("chạy trọn chu trình LOCKED -> xòe tay ARM -> vuốt phải NEXT -> nắm tay LOCK", () => {
    const engine = new GestureEngine({
      holdMs: 300,
      cooldownMs: 1000,
      swipeWindowMs: 400,
      swipeMinDist: 2.5,
      swipeMinSpeed: 5,
      autoLockMs: 5000,
    });

    const emitted: GestureEvent[] = [];
    engine.onEvent((ev) => emitted.push(ev));

    const W = staticFixture.frameWidth;
    const H = staticFixture.frameHeight;
    const openPalm = staticFixture.openPalmWithThumbTucked as RawHandInput;
    const closedFist = staticFixture.closedFistWithThumbOut as RawHandInput;
    const neutralHand = staticFixture.pointingIndexOnly as RawHandInput;

    // 1. Đang LOCKED, vuốt phải mạnh (x raw giảm -> x' tăng): phải bị bỏ qua
    engine.processFrame([cloneHandAtOffset(neutralHand, 0.25)], W, H, 0);
    engine.processFrame([cloneHandAtOffset(neutralHand, 0.0)], W, H, 80);
    engine.processFrame([cloneHandAtOffset(neutralHand, -0.25)], W, H, 160);
    expect(engine.getState()).toBe("LOCKED");
    expect(emitted).toEqual([]);

    // 2. Giữ xòe tay đủ 300ms -> ARM
    engine.processFrame([openPalm], W, H, 300);
    engine.processFrame([openPalm], W, H, 450);
    engine.processFrame([openPalm], W, H, 620);
    expect(engine.getState()).toBe("ARMED");
    expect(emitted.map((e) => e.command)).toEqual(["ARM"]);

    // 3. Chờ qua khoảng ổn định sau ARM (300ms) rồi vuốt phải -> NEXT
    // Lưu ý: x' = 1 - x nên muốn x' tăng (vuốt phải trên màn hình gương), x raw giảm dần
    // handScale của pointingIndexOnly trên 1280x720 là (0.80 - 0.60) * 720 = 144 px
    // Giảm x raw từ +0.20 xuống -0.15 -> dx' = 0.35 * 1280 = 448 px = 3.11 * handScale
    engine.processFrame([cloneHandAtOffset(neutralHand, 0.20)], W, H, 1000);
    engine.processFrame([cloneHandAtOffset(neutralHand, 0.02)], W, H, 1080);
    engine.processFrame([cloneHandAtOffset(neutralHand, -0.15)], W, H, 1160);
    expect(emitted.map((e) => e.command)).toEqual(["ARM", "NEXT"]);

    // 4. Giữ nắm tay đủ 300ms -> LOCK
    engine.processFrame([closedFist], W, H, 1500);
    engine.processFrame([closedFist], W, H, 1650);
    engine.processFrame([closedFist], W, H, 1820);
    expect(engine.getState()).toBe("LOCKED");
    expect(emitted.map((e) => e.command)).toEqual(["ARM", "NEXT", "LOCK"]);
  });

  it("xử lý tay biến mất giữa chừng khi đang giữ xòe tay", () => {
    const engine = new GestureEngine({ holdMs: 300 });
    const W = staticFixture.frameWidth;
    const H = staticFixture.frameHeight;
    const openPalm = staticFixture.openPalmWithThumbTucked as RawHandInput;

    engine.processFrame([openPalm], W, H, 0);
    engine.processFrame([openPalm], W, H, 200);
    // Tay biến mất ở t=250
    const lost = engine.processFrame([], W, H, 250);
    expect(lost.holdProgress).toBe(0);

    // Tay xuất hiện lại ở t=350: phải giữ lại từ đầu, chưa thể ARM ngay
    const back = engine.processFrame([openPalm], W, H, 350);
    expect(back.state).toBe("LOCKED");
    expect(back.events).toEqual([]);
  });
});
