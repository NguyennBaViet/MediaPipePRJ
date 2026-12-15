export interface RawLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface RawCannedGesture {
  categoryName: string;
  score: number;
}

export interface RawHandInput {
  landmarks: readonly RawLandmark[];
  handedness?: string | null;
  handednessScore?: number | null;
  cannedGesture?: RawCannedGesture | null;
}

export interface PixelPoint {
  x: number;
  y: number;
  z: number;
}

export interface NormalizedHand {
  /** Vị trí ban đầu của bàn tay trong danh sách MediaPipe trả về */
  handIndex: number;
  /** 21 điểm mốc đã đảo trục ngang x' = 1 - x và quy đổi sang pixel */
  landmarks: PixelPoint[];
  /** Điểm 0: cổ tay (pixel) */
  wrist: PixelPoint;
  /** Điểm 9: khớp gốc ngón giữa (pixel) */
  middleMcp: PixelPoint;
  /** Khoảng cách pixel giữa điểm 0 và điểm 9 dùng để chuẩn hóa bất biến theo khoảng cách */
  handScale: number;
  handedness: string | null;
  handednessScore: number | null;
  cannedGesture: RawCannedGesture | null;
}

export const REQUIRED_LANDMARK_COUNT = 21;
export const WRIST_LANDMARK_INDEX = 0;
export const MIDDLE_MCP_LANDMARK_INDEX = 9;

/**
 * Tính khoảng cách Euclid 2D giữa hai điểm trên mặt phẳng ảnh (pixel).
 */
export function distance2D(
  a: Pick<PixelPoint, "x" | "y">,
  b: Pick<PixelPoint, "x" | "y">,
): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Kiểm tra kích thước khung hình hợp lệ trước khi quy đổi tọa độ.
 */
function assertValidFrameSize(frameWidth: number, frameHeight: number): void {
  if (!Number.isFinite(frameWidth) || frameWidth <= 0) {
    throw new RangeError(`frameWidth không hợp lệ: ${frameWidth}`);
  }
  if (!Number.isFinite(frameHeight) || frameHeight <= 0) {
    throw new RangeError(`frameHeight không hợp lệ: ${frameHeight}`);
  }
}

/**
 * Đảo trục ngang x' = 1 - x và chuyển tọa độ chuẩn hóa [0..1] sang pixel.
 */
export function mirrorAndScaleLandmark(
  landmark: RawLandmark,
  frameWidth: number,
  frameHeight: number,
): PixelPoint {
  assertValidFrameSize(frameWidth, frameHeight);

  const mirroredX = 1 - landmark.x;
  return {
    x: mirroredX * frameWidth,
    y: landmark.y * frameHeight,
    z: (landmark.z ?? 0) * frameWidth,
  };
}

/**
 * Chuẩn hóa một bàn tay: kiểm tra đủ 21 điểm, đổi sang pixel lật gương và tính handScale.
 * Trả về null nếu dữ liệu điểm mốc không hợp lệ hoặc handScale <= 0.
 */
export function normalizeHand(
  hand: RawHandInput,
  frameWidth: number,
  frameHeight: number,
  handIndex = 0,
): NormalizedHand | null {
  assertValidFrameSize(frameWidth, frameHeight);

  if (hand.landmarks.length < REQUIRED_LANDMARK_COUNT) {
    return null;
  }

  const pixelLandmarks: PixelPoint[] = [];
  for (let i = 0; i < REQUIRED_LANDMARK_COUNT; i++) {
    const lm = hand.landmarks[i];
    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) {
      return null;
    }
    if (lm.z !== undefined && !Number.isFinite(lm.z)) {
      return null;
    }
    pixelLandmarks.push(mirrorAndScaleLandmark(lm, frameWidth, frameHeight));
  }

  const wrist = pixelLandmarks[WRIST_LANDMARK_INDEX];
  const middleMcp = pixelLandmarks[MIDDLE_MCP_LANDMARK_INDEX];
  if (!wrist || !middleMcp) {
    return null;
  }

  const handScale = distance2D(wrist, middleMcp);
  if (!Number.isFinite(handScale) || handScale <= 0) {
    return null;
  }

  return {
    handIndex,
    landmarks: pixelLandmarks,
    wrist,
    middleMcp,
    handScale,
    handedness: hand.handedness ?? null,
    handednessScore: hand.handednessScore ?? null,
    cannedGesture: hand.cannedGesture ?? null,
  };
}

/**
 * Chuẩn hóa toàn bộ các bàn tay hợp lệ trong khung hình.
 */
export function normalizeAllHands(
  hands: readonly RawHandInput[],
  frameWidth: number,
  frameHeight: number,
): NormalizedHand[] {
  assertValidFrameSize(frameWidth, frameHeight);

  const normalized: NormalizedHand[] = [];
  for (let i = 0; i < hands.length; i++) {
    const hand = hands[i];
    if (!hand) {
      continue;
    }
    const item = normalizeHand(hand, frameWidth, frameHeight, i);
    if (item) {
      normalized.push(item);
    }
  }
  return normalized;
}

/**
 * Khi có nhiều bàn tay trong khung hình, chỉ chọn bàn tay có handScale lớn nhất
 * (tức người đứng gần camera nhất / bàn tay chính).
 */
export function selectPrimaryHand(
  hands: readonly RawHandInput[],
  frameWidth: number,
  frameHeight: number,
): NormalizedHand | null {
  const normalizedHands = normalizeAllHands(hands, frameWidth, frameHeight);
  if (normalizedHands.length === 0) {
    return null;
  }

  let primary = normalizedHands[0]!;
  for (let i = 1; i < normalizedHands.length; i++) {
    const candidate = normalizedHands[i];
    if (candidate && candidate.handScale > primary.handScale) {
      primary = candidate;
    }
  }

  return primary;
}
