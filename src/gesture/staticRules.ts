import {
  distance2D,
  REQUIRED_LANDMARK_COUNT,
  WRIST_LANDMARK_INDEX,
  type NormalizedHand,
} from "../tracking/normalize";

export type FingerName = "index" | "middle" | "ring" | "pinky";

export type StaticGestureLabel = "OPEN_PALM" | "CLOSED_FIST" | "NONE";

export interface FingerJointPair {
  name: FingerName;
  labelVi: string;
  tipIndex: number;
  pipIndex: number;
}

/**
 * 4 cặp (đầu ngón, khớp giữa) dùng cho quy tắc cử chỉ tĩnh (không xét ngón cái).
 */
export const FINGER_JOINT_PAIRS: readonly FingerJointPair[] = [
  { name: "index", labelVi: "Ngón trỏ", tipIndex: 8, pipIndex: 6 },
  { name: "middle", labelVi: "Ngón giữa", tipIndex: 12, pipIndex: 10 },
  { name: "ring", labelVi: "Ngón áp út", tipIndex: 16, pipIndex: 14 },
  { name: "pinky", labelVi: "Ngón út", tipIndex: 20, pipIndex: 18 },
];

export interface FingerStates {
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
}

export interface RuleBasedStaticResult {
  gesture: StaticGestureLabel;
  extendedCount: number;
  fingers: FingerStates;
}

export interface MediaPipeStaticResult {
  gesture: StaticGestureLabel;
  rawCategory: string | null;
  score: number | null;
}

export interface StaticGestureComparison {
  ruleBased: RuleBasedStaticResult;
  mediaPipe: MediaPipeStaticResult;
}

const EMPTY_FINGER_STATES: FingerStates = {
  index: false,
  middle: false,
  ring: false,
  pinky: false,
};

/**
 * Phân loại cử chỉ tĩnh theo quy tắc hình học:
 * - Một ngón (trừ ngón cái) được tính là duỗi khi khoảng cách đầu ngón-cổ tay > khớp giữa-cổ tay.
 * - Nắm tay (CLOSED_FIST): 0 ngón duỗi.
 * - Xòe tay (OPEN_PALM): cả 4 ngón duỗi.
 */
export function classifyStaticRuleBased(
  hand: NormalizedHand | null,
): RuleBasedStaticResult {
  if (!hand || hand.landmarks.length < REQUIRED_LANDMARK_COUNT) {
    return {
      gesture: "NONE",
      extendedCount: 0,
      fingers: { ...EMPTY_FINGER_STATES },
    };
  }

  const wrist = hand.landmarks[WRIST_LANDMARK_INDEX];
  if (!wrist) {
    return {
      gesture: "NONE",
      extendedCount: 0,
      fingers: { ...EMPTY_FINGER_STATES },
    };
  }

  const fingers: FingerStates = { ...EMPTY_FINGER_STATES };
  let extendedCount = 0;

  for (const pair of FINGER_JOINT_PAIRS) {
    const tip = hand.landmarks[pair.tipIndex];
    const pip = hand.landmarks[pair.pipIndex];
    if (!tip || !pip) {
      continue;
    }

    const tipToWrist = distance2D(tip, wrist);
    const pipToWrist = distance2D(pip, wrist);
    const isExtended = tipToWrist > pipToWrist;

    fingers[pair.name] = isExtended;
    if (isExtended) {
      extendedCount += 1;
    }
  }

  let gesture: StaticGestureLabel = "NONE";
  if (extendedCount === 4) {
    gesture = "OPEN_PALM";
  } else if (extendedCount === 0) {
    gesture = "CLOSED_FIST";
  }

  return {
    gesture,
    extendedCount,
    fingers,
  };
}

/**
 * Quy đổi nhãn có sẵn của MediaPipe GestureRecognizer trên cùng khung hình
 * sang cùng tập nhãn tĩnh để đối chiếu công bằng.
 */
export function mapMediaPipeStaticGesture(
  hand: NormalizedHand | null,
  minConfidence = 0,
): MediaPipeStaticResult {
  if (!hand || !hand.cannedGesture) {
    return {
      gesture: "NONE",
      rawCategory: null,
      score: null,
    };
  }

  const { categoryName, score } = hand.cannedGesture;
  if (score < minConfidence) {
    return {
      gesture: "NONE",
      rawCategory: categoryName,
      score,
    };
  }

  let gesture: StaticGestureLabel = "NONE";
  if (categoryName === "Open_Palm") {
    gesture = "OPEN_PALM";
  } else if (categoryName === "Closed_Fist") {
    gesture = "CLOSED_FIST";
  }

  return {
    gesture,
    rawCategory: categoryName,
    score,
  };
}

/**
 * Đánh giá song song cả rule-based và nhãn có sẵn của MediaPipe trên cùng một bàn tay chính.
 */
export function evaluateStaticGestures(
  hand: NormalizedHand | null,
  minMediaPipeConfidence = 0,
): StaticGestureComparison {
  return {
    ruleBased: classifyStaticRuleBased(hand),
    mediaPipe: mapMediaPipeStaticGesture(hand, minMediaPipeConfidence),
  };
}

/**
 * Nhãn hiển thị tiếng Việt ngắn gọn cho UI.
 */
export function formatStaticGestureLabelVi(gesture: StaticGestureLabel): string {
  switch (gesture) {
    case "OPEN_PALM":
      return "Xòe tay";
    case "CLOSED_FIST":
      return "Nắm tay";
    case "NONE":
      return "Trung gian / Không rõ";
  }
}
