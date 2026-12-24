import {
  distance2D,
  selectPrimaryHand,
  type NormalizedHand,
  type RawHandInput,
} from "../tracking/normalize";
import {
  DEFAULT_GESTURE_PARAMS,
  normalizeGestureParams,
  type GestureParams,
} from "./params";
import {
  evaluateStaticGestures,
  FINGER_JOINT_PAIRS,
  type StaticGestureComparison,
  type StaticGestureLabel,
} from "./staticRules";
import {
  SwipeDetector,
  type SwipeDetectionResult,
  type SwipeDirection,
} from "./swipeDetector";

export type EngineState = "LOCKED" | "ARMED";

export type GestureCommand = "NEXT" | "PREVIOUS" | "ARM" | "LOCK";

export type EventSource = "GESTURE" | "AUTO_LOCK" | "MANUAL";

export interface GestureEvent {
  command: GestureCommand;
  timestampMs: number;
  source: EventSource;
  /** Thời gian xử lý khung hình MediaPipe (ms), nếu có */
  procTimeMs: number | null;
  /** Mốc thời điểm bắt đầu cử động (ms) dùng để tính latency_motion_ms */
  motionStartTimestampMs: number | null;
  /** Nhãn đối chiếu MediaPipe có sẵn trên cùng khung hình (Open_Palm / Closed_Fist / ...) */
  mediaPipeStaticGesture: StaticGestureLabel;
  mediaPipeRawCategory: string | null;
  mediaPipeScore: number | null;
}

export interface StateMachineFrameInput {
  timestampMs: number;
  staticGesture: StaticGestureLabel;
  swipeDirection: SwipeDirection | null;
  swipeMotionStartMs: number | null;
  staticMotionStartMs: number | null;
  procTimeMs?: number | null;
  staticComparison?: StaticGestureComparison | null;
}

export interface StateMachineSnapshot {
  state: EngineState;
  events: GestureEvent[];
  holdTarget: StaticGestureLabel | null;
  holdProgress: number;
  cooldownRemainingMs: number;
  autoLockRemainingMs: number | null;
}

export interface GestureFrameOutput extends StateMachineSnapshot {
  primaryHand: NormalizedHand | null;
  staticComparison: StaticGestureComparison;
  swipeResult: SwipeDetectionResult;
}

export type GestureEventListener = (event: GestureEvent) => void;

const EMPTY_SWIPE_RESULT: SwipeDetectionResult = {
  direction: null,
  instantSpeed: 0,
  normalizedDistance: 0,
  swipeSpeed: 0,
  verticalRatio: 0,
  motionStartTimestampMs: null,
  diagnosticNote: null,
};

/**
 * Máy trạng thái thuần túy điều phối LOCKED <-> ARMED, holdMs, cooldownMs và autoLockMs.
 * Không phụ thuộc DOM để kiểm thử và chạy replay trong Node.
 */
export class GestureStateMachine {
  private state: EngineState;
  private holdGesture: StaticGestureLabel | null = null;
  private holdStartMs: number | null = null;
  private cooldownUntilMs = 0;
  private lastActivityMs: number | null = null;

  public constructor(initialState: EngineState = "LOCKED") {
    this.state = initialState;
  }

  public getState(): EngineState {
    return this.state;
  }

  /**
   * Ép đặt trạng thái trực tiếp (dùng cho nút khóa/mở khóa thủ công trên UI
   * hoặc đặt trạng thái xuất phát trước mỗi lần thử thực nghiệm).
   */
  public forceState(
    nextState: EngineState,
    timestampMs = 0,
    emitEvent = false,
  ): GestureEvent | null {
    const previousState = this.state;
    this.state = nextState;
    this.holdGesture = null;
    this.holdStartMs = null;
    this.cooldownUntilMs = 0;
    this.lastActivityMs = nextState === "ARMED" ? timestampMs : null;

    if (emitEvent && previousState !== nextState) {
      return {
        command: nextState === "ARMED" ? "ARM" : "LOCK",
        timestampMs,
        source: "MANUAL",
        procTimeMs: null,
        motionStartTimestampMs: null,
        mediaPipeStaticGesture: "NONE",
        mediaPipeRawCategory: null,
        mediaPipeScore: null,
      };
    }

    return null;
  }

  /**
   * Đặt lại hoàn toàn trạng thái về LOCKED (hoặc trạng thái chỉ định).
   */
  public reset(initialState: EngineState = "LOCKED"): void {
    this.forceState(initialState, 0, false);
  }

  /**
   * Xử lý một bước cập nhật theo thời gian timestampMs.
   */
  public step(
    input: StateMachineFrameInput,
    params: GestureParams = DEFAULT_GESTURE_PARAMS,
  ): StateMachineSnapshot {
    const events: GestureEvent[] = [];
    const { timestampMs } = input;

    const mpStatic = input.staticComparison?.mediaPipe.gesture ?? "NONE";
    const mpRaw = input.staticComparison?.mediaPipe.rawCategory ?? null;
    const mpScore = input.staticComparison?.mediaPipe.score ?? null;
    const procTimeMs = input.procTimeMs ?? null;

    // 1. Kiểm tra tự động khóa về LOCKED nếu đang ARMED quá autoLockMs không có lệnh
    if (
      this.state === "ARMED" &&
      params.autoLockMs !== null &&
      params.autoLockMs > 0
    ) {
      if (this.lastActivityMs === null) {
        this.lastActivityMs = timestampMs;
      } else if (timestampMs - this.lastActivityMs >= params.autoLockMs) {
        this.state = "LOCKED";
        this.holdGesture = null;
        this.holdStartMs = null;
        this.cooldownUntilMs = 0;
        this.lastActivityMs = null;

        events.push({
          command: "LOCK",
          timestampMs,
          source: "AUTO_LOCK",
          procTimeMs,
          motionStartTimestampMs: null,
          mediaPipeStaticGesture: mpStatic,
          mediaPipeRawCategory: mpRaw,
          mediaPipeScore: mpScore,
        });
      }
    }

    // 2. Theo dõi cử chỉ tĩnh giữ ổn định đủ holdMs để chuyển trạng thái
    const targetStatic: StaticGestureLabel =
      this.state === "LOCKED" ? "OPEN_PALM" : "CLOSED_FIST";

    if (input.staticGesture === targetStatic) {
      if (this.holdGesture !== targetStatic) {
        this.holdGesture = targetStatic;
        this.holdStartMs = timestampMs;
      }
    } else {
      this.holdGesture = null;
      this.holdStartMs = null;
    }

    let holdProgress = 0;
    if (this.holdGesture === targetStatic && this.holdStartMs !== null) {
      const heldDuration = Math.max(0, timestampMs - this.holdStartMs);
      holdProgress = params.holdMs > 0 ? Math.min(1, heldDuration / params.holdMs) : 1;

      if (heldDuration >= params.holdMs) {
        if (this.state === "LOCKED" && targetStatic === "OPEN_PALM") {
          this.state = "ARMED";
          this.lastActivityMs = timestampMs;
          this.cooldownUntilMs = 0;
          events.push({
            command: "ARM",
            timestampMs,
            source: "GESTURE",
            procTimeMs,
            motionStartTimestampMs: input.staticMotionStartMs ?? this.holdStartMs,
            mediaPipeStaticGesture: mpStatic,
            mediaPipeRawCategory: mpRaw,
            mediaPipeScore: mpScore,
          });
        } else if (this.state === "ARMED" && targetStatic === "CLOSED_FIST") {
          this.state = "LOCKED";
          this.lastActivityMs = null;
          this.cooldownUntilMs = 0;
          events.push({
            command: "LOCK",
            timestampMs,
            source: "GESTURE",
            procTimeMs,
            motionStartTimestampMs: input.staticMotionStartMs ?? this.holdStartMs,
            mediaPipeStaticGesture: mpStatic,
            mediaPipeRawCategory: mpRaw,
            mediaPipeScore: mpScore,
          });
        }

        this.holdGesture = null;
        this.holdStartMs = null;
        holdProgress = 0;
      }
    }

    // 3. Xử lý cử chỉ vuốt: chỉ phát lệnh khi đang ARMED và đã hết cooldownMs
    if (
      this.state === "ARMED" &&
      input.swipeDirection !== null &&
      timestampMs >= this.cooldownUntilMs
    ) {
      this.cooldownUntilMs = timestampMs + params.cooldownMs;
      this.lastActivityMs = timestampMs;
      this.holdGesture = null;
      this.holdStartMs = null;
      holdProgress = 0;

      events.push({
        command: input.swipeDirection,
        timestampMs,
        source: "GESTURE",
        procTimeMs,
        motionStartTimestampMs: input.swipeMotionStartMs,
        mediaPipeStaticGesture: mpStatic,
        mediaPipeRawCategory: mpRaw,
        mediaPipeScore: mpScore,
      });
    }

    const cooldownRemainingMs =
      this.state === "ARMED" ? Math.max(0, this.cooldownUntilMs - timestampMs) : 0;

    const autoLockRemainingMs =
      this.state === "ARMED" &&
      params.autoLockMs !== null &&
      params.autoLockMs > 0 &&
      this.lastActivityMs !== null
        ? Math.max(0, params.autoLockMs - (timestampMs - this.lastActivityMs))
        : null;

    return {
      state: this.state,
      events,
      holdTarget: this.holdGesture,
      holdProgress,
      cooldownRemainingMs,
      autoLockRemainingMs,
    };
  }
}

/**
 * Bộ máy nhận diện cử chỉ hoàn chỉnh (GestureEngine):
 * nhận điểm mốc thô -> chuẩn hóa & chọn tay chính -> rule tĩnh + vuốt -> máy trạng thái -> phát sự kiện.
 * Thuần TypeScript, không phụ thuộc DOM, dùng chung cho trình duyệt, Vitest và script replay Node.
 */
export class GestureEngine {
  private params: GestureParams;
  private readonly swipeDetector = new SwipeDetector();
  private readonly stateMachine: GestureStateMachine;
  private readonly listeners = new Set<GestureEventListener>();

  // Bộ theo dõi tốc độ chuyển động của ngón tay + cổ tay để xác định mốc bắt đầu cử động cho cả cử chỉ tĩnh
  private prevFingerDistances: number[] | null = null;
  private prevFingerTimestampMs: number | null = null;
  private staticMotionStartMs: number | null = null;

  public constructor(
    params: Partial<GestureParams> = {},
    initialState: EngineState = "LOCKED",
  ) {
    this.params = normalizeGestureParams(params);
    this.stateMachine = new GestureStateMachine(initialState);
  }

  public getParams(): GestureParams {
    return { ...this.params };
  }

  public updateParams(partial: Partial<GestureParams>): GestureParams {
    this.params = normalizeGestureParams({ ...this.params, ...partial });
    return this.getParams();
  }

  public getState(): EngineState {
    return this.stateMachine.getState();
  }

  public onEvent(listener: GestureEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public forceState(
    nextState: EngineState,
    timestampMs = 0,
    emitEvent = true,
  ): GestureEvent | null {
    this.swipeDetector.clear();
    this.resetStaticMotionTracker();
    const event = this.stateMachine.forceState(nextState, timestampMs, emitEvent);
    if (event) {
      this.emit(event);
    }
    return event;
  }

  public reset(initialState: EngineState = "LOCKED"): void {
    this.swipeDetector.clear();
    this.resetStaticMotionTracker();
    this.stateMachine.reset(initialState);
  }

  /**
   * Xử lý một khung hình mới (từ MediaPipe hoặc từ file JSON replay).
   */
  public processFrame(
    rawHands: readonly RawHandInput[],
    frameWidth: number,
    frameHeight: number,
    timestampMs: number,
    procTimeMs: number | null = null,
  ): GestureFrameOutput {
    const primaryHand = selectPrimaryHand(rawHands, frameWidth, frameHeight);
    const staticComparison = evaluateStaticGestures(primaryHand, this.params.minConfidence);

    const swipeResult = this.swipeDetector.update(primaryHand, timestampMs, {
      swipeWindowMs: this.params.swipeWindowMs,
      swipeMinDist: this.params.swipeMinDist,
      swipeMinSpeed: this.params.swipeMinSpeed,
      maxVerticalRatio: this.params.maxVerticalRatio,
      motionStartSpeed: this.params.motionStartSpeed,
    });

    const staticMotionStartMs = this.updateStaticMotionStart(
      primaryHand,
      timestampMs,
      swipeResult.instantSpeed,
    );

    const prevState = this.stateMachine.getState();
    const snapshot = this.stateMachine.step(
      {
        timestampMs,
        staticGesture: staticComparison.ruleBased.gesture,
        swipeDirection: swipeResult.direction,
        swipeMotionStartMs: swipeResult.motionStartTimestampMs,
        staticMotionStartMs,
        procTimeMs,
        staticComparison,
      },
      this.params,
    );

    // Nếu vừa chuyển trạng thái hoặc vừa phát lệnh vuốt, xóa bộ đệm vuốt để tránh dư âm chuyển động
    if (
      snapshot.state !== prevState ||
      snapshot.events.some((ev) => ev.command === "NEXT" || ev.command === "PREVIOUS")
    ) {
      this.swipeDetector.clear();
    }

    for (const event of snapshot.events) {
      this.emit(event);
    }

    return {
      ...snapshot,
      primaryHand,
      staticComparison,
      swipeResult: primaryHand ? swipeResult : { ...EMPTY_SWIPE_RESULT },
    };
  }

  private emit(event: GestureEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private resetStaticMotionTracker(): void {
    this.prevFingerDistances = null;
    this.prevFingerTimestampMs = null;
    this.staticMotionStartMs = null;
  }

  /**
   * Theo dõi thời điểm bắt đầu cử động cho cử chỉ tĩnh (kết hợp tốc độ cổ tay và tốc độ co/duỗi đầu ngón tay),
   * giữ nguyên mốc khi người dùng đang giữ yên tư thế trong holdMs.
   */
  private updateStaticMotionStart(
    hand: NormalizedHand | null,
    timestampMs: number,
    wristSpeed: number,
  ): number | null {
    if (!hand || hand.handScale <= 0) {
      this.resetStaticMotionTracker();
      return null;
    }

    const wrist = hand.wrist;
    const currentDists = FINGER_JOINT_PAIRS.map((pair) => {
      const tip = hand.landmarks[pair.tipIndex];
      return tip ? distance2D(tip, wrist) / hand.handScale : 0;
    });

    let fingerSpeed = 0;
    if (
      this.prevFingerDistances &&
      this.prevFingerTimestampMs !== null &&
      timestampMs > this.prevFingerTimestampMs
    ) {
      const dtSec = (timestampMs - this.prevFingerTimestampMs) / 1000;
      let maxDelta = 0;
      for (let i = 0; i < currentDists.length; i++) {
        const prevD = this.prevFingerDistances[i] ?? 0;
        const currD = currentDists[i] ?? 0;
        maxDelta = Math.max(maxDelta, Math.abs(currD - prevD));
      }
      fingerSpeed = maxDelta / dtSec;
    }

    const combinedSpeed = Math.max(wristSpeed, fingerSpeed);
    if (combinedSpeed >= this.params.motionStartSpeed) {
      if (this.staticMotionStartMs === null) {
        this.staticMotionStartMs = this.prevFingerTimestampMs ?? timestampMs;
      }
    }

    this.prevFingerDistances = currentDists;
    this.prevFingerTimestampMs = timestampMs;

    return this.staticMotionStartMs;
  }
}

export function formatEngineStateVi(state: EngineState): string {
  return state === "ARMED" ? "ĐANG KÍCH HOẠT (ARMED)" : "ĐANG KHÓA (LOCKED)";
}
