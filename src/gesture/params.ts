export interface GestureParams {
  /** Thời gian giữ ổn định cử chỉ tĩnh để chuyển LOCKED <-> ARMED (ms) */
  holdMs: number;
  /** Thời gian chờ sau mỗi lệnh vuốt để tránh kích hoạt lặp khi thu tay về (ms) */
  cooldownMs: number;
  /** Độ dài cửa sổ trượt theo dõi cổ tay cho cử chỉ vuốt (ms) */
  swipeWindowMs: number;
  /** Quãng đường vuốt ngang tối thiểu chuẩn hóa theo handScale */
  swipeMinDist: number;
  /** Tốc độ vuốt tối thiểu (đơn vị: handScale / giây) */
  swipeMinSpeed: number;
  /** Tỷ lệ lệch dọc tối đa |dy| / |dx| */
  maxVerticalRatio: number;
  /** Tự động khóa về LOCKED nếu không có lệnh trong khoảng thời gian này (ms), null = tắt */
  autoLockMs: number | null;
  /** Ngưỡng tin cậy của MediaPipe GestureRecognizer (0.3 - 0.7) */
  minConfidence: number;
  /** Ngưỡng tốc độ thấp để đánh dấu mốc bắt đầu cử động cho latency_motion_ms (handScale / giây) */
  motionStartSpeed: number;
}

export interface NumericParamBound {
  min: number;
  max: number;
  step: number;
  labelVi: string;
  unit: string;
}

export type NumericGestureParamKey = Exclude<keyof GestureParams, "autoLockMs">;

export const GESTURE_PARAM_BOUNDS: Record<NumericGestureParamKey, NumericParamBound> = {
  holdMs: { min: 150, max: 600, step: 25, labelVi: "Thời gian giữ tĩnh (holdMs)", unit: "ms" },
  cooldownMs: { min: 500, max: 1500, step: 50, labelVi: "Thời gian nghỉ sau vuốt (cooldownMs)", unit: "ms" },
  swipeWindowMs: { min: 250, max: 600, step: 25, labelVi: "Cửa sổ vuốt (swipeWindowMs)", unit: "ms" },
  swipeMinDist: { min: 1.5, max: 4.0, step: 0.1, labelVi: "Quãng đường vuốt tối thiểu", unit: "handScale" },
  swipeMinSpeed: { min: 3.0, max: 8.0, step: 0.2, labelVi: "Tốc độ vuốt tối thiểu", unit: "handScale/s" },
  maxVerticalRatio: { min: 0.3, max: 0.7, step: 0.05, labelVi: "Tỷ lệ lệch dọc tối đa", unit: "tỷ lệ" },
  minConfidence: { min: 0.3, max: 0.7, step: 0.05, labelVi: "Ngưỡng tin cậy MediaPipe", unit: "điểm" },
  motionStartSpeed: { min: 0.2, max: 2.5, step: 0.1, labelVi: "Ngưỡng bắt đầu cử động", unit: "handScale/s" },
};

export const AUTO_LOCK_BOUNDS: NumericParamBound = {
  min: 3000,
  max: 10000,
  step: 500,
  labelVi: "Tự khóa khi rảnh (autoLockMs)",
  unit: "ms",
};

/**
 * Bộ tham số khởi đầu theo đặc tả đề tài (sẽ được hiệu chỉnh qua thực nghiệm).
 */
export const DEFAULT_GESTURE_PARAMS: GestureParams = {
  holdMs: 300,
  cooldownMs: 1000,
  swipeWindowMs: 400,
  swipeMinDist: 2.5,
  swipeMinSpeed: 5.0,
  maxVerticalRatio: 0.5,
  autoLockMs: 5000,
  minConfidence: 0.5,
  motionStartSpeed: 0.8,
};

/**
 * Preset tham số nhạy hơn vẫn chuẩn hóa theo handScale, hữu ích cho webcam laptop FPS trung bình.
 */
export const RESPONSIVE_GESTURE_PARAMS: GestureParams = {
  ...DEFAULT_GESTURE_PARAMS,
  swipeWindowMs: 550,
  swipeMinDist: 1.6,
  swipeMinSpeed: 3.2,
  minConfidence: 0.4,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Chuẩn hóa và giới hạn bộ tham số trong dải hợp lệ để tránh giá trị sai lệch từ UI hoặc file JSON.
 */
export function normalizeGestureParams(
  partial: Partial<GestureParams> = {},
): GestureParams {
  const merged: GestureParams = {
    ...DEFAULT_GESTURE_PARAMS,
    ...partial,
  };

  const normalizedAutoLock =
    merged.autoLockMs === null || merged.autoLockMs <= 0
      ? null
      : clamp(merged.autoLockMs, AUTO_LOCK_BOUNDS.min, AUTO_LOCK_BOUNDS.max);

  return {
    holdMs: clamp(merged.holdMs, GESTURE_PARAM_BOUNDS.holdMs.min, GESTURE_PARAM_BOUNDS.holdMs.max),
    cooldownMs: clamp(
      merged.cooldownMs,
      GESTURE_PARAM_BOUNDS.cooldownMs.min,
      GESTURE_PARAM_BOUNDS.cooldownMs.max,
    ),
    swipeWindowMs: clamp(
      merged.swipeWindowMs,
      GESTURE_PARAM_BOUNDS.swipeWindowMs.min,
      GESTURE_PARAM_BOUNDS.swipeWindowMs.max,
    ),
    swipeMinDist: clamp(
      merged.swipeMinDist,
      GESTURE_PARAM_BOUNDS.swipeMinDist.min,
      GESTURE_PARAM_BOUNDS.swipeMinDist.max,
    ),
    swipeMinSpeed: clamp(
      merged.swipeMinSpeed,
      GESTURE_PARAM_BOUNDS.swipeMinSpeed.min,
      GESTURE_PARAM_BOUNDS.swipeMinSpeed.max,
    ),
    maxVerticalRatio: clamp(
      merged.maxVerticalRatio,
      GESTURE_PARAM_BOUNDS.maxVerticalRatio.min,
      GESTURE_PARAM_BOUNDS.maxVerticalRatio.max,
    ),
    autoLockMs: normalizedAutoLock,
    minConfidence: clamp(
      merged.minConfidence,
      GESTURE_PARAM_BOUNDS.minConfidence.min,
      GESTURE_PARAM_BOUNDS.minConfidence.max,
    ),
    motionStartSpeed: clamp(
      merged.motionStartSpeed,
      GESTURE_PARAM_BOUNDS.motionStartSpeed.min,
      GESTURE_PARAM_BOUNDS.motionStartSpeed.max,
    ),
  };
}
