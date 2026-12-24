import type { NormalizedHand } from "../tracking/normalize";

export type SwipeDirection = "NEXT" | "PREVIOUS";

export interface SwipeParams {
  /** Độ dài cửa sổ trượt tính bằng mili-giây */
  swipeWindowMs: number;
  /** Quãng đường ngang tối thiểu chuẩn hóa theo handScale */
  swipeMinDist: number;
  /** Tốc độ ngang tối thiểu (đơn vị: handScale / giây) */
  swipeMinSpeed: number;
  /** Tỷ lệ lệch dọc tối đa |dy| / |dx| */
  maxVerticalRatio: number;
  /** Ngưỡng tốc độ cổ tay thấp để đánh dấu thời điểm bắt đầu cử động (handScale / giây) */
  motionStartSpeed: number;
}

export const DEFAULT_SWIPE_PARAMS: SwipeParams = {
  swipeWindowMs: 400,
  swipeMinDist: 2.5,
  swipeMinSpeed: 5,
  maxVerticalRatio: 0.5,
  motionStartSpeed: 0.8,
};

/** Cho phép mất dấu tay thoáng qua do nhòe chuyển động (ví dụ rớt 1-2 khung hình) */
const MAX_DROPOUT_MS = 220;
/** Ngưỡng chặn nhảy cóc giữa 2 bàn tay khác nhau hoặc tay xuất hiện lại ở vị trí xa */
const MAX_SINGLE_STEP_DIST_NORM = 2.8;
const MAX_TELEPORT_SPEED_SCALE_PER_SEC = 55;
const MAX_TELEPORT_MIN_STEP_DIST_NORM = 1.8;
/** Khoảng thời gian tối thiểu của một cú vuốt hợp lệ (tránh nhiễu 1 khung hình) */
const MIN_SWIPE_DURATION_MS = 60;

export interface WristSample {
  timestampMs: number;
  x: number;
  y: number;
  scale: number;
}

export interface SwipeDetectionResult {
  /** Hướng vuốt phát hiện được trên khung hình hiện tại, hoặc null nếu chưa đạt ngưỡng */
  direction: SwipeDirection | null;
  /** Tốc độ tức thời của cổ tay tại khung hình hiện tại (handScale / giây) */
  instantSpeed: number;
  /** Quãng đường ngang chuẩn hóa của đoạn vuốt đạt ngưỡng (hoặc lớn nhất trong cửa sổ) */
  normalizedDistance: number;
  /** Tốc độ trung bình của đoạn vuốt đạt ngưỡng (hoặc lớn nhất trong cửa sổ) */
  swipeSpeed: number;
  /** Tỷ lệ lệch dọc |dy| / |dx| */
  verticalRatio: number;
  /** Thời điểm cổ tay bắt đầu vượt ngưỡng motionStartSpeed (ms), null nếu chưa vượt */
  motionStartTimestampMs: number | null;
  /** Trạng thái chẩn đoán lý do chưa kích hoạt (phục vụ hiệu chỉnh trên UI) */
  diagnosticNote: string | null;
}

/**
 * Bộ phát hiện cử chỉ vuốt ngang dựa trên bộ đệm trượt của điểm cổ tay (điểm 0).
 * Thuần TypeScript, không phụ thuộc DOM để chạy lại (replay) và kiểm thử trong Node.
 */
export class SwipeDetector {
  private buffer: WristSample[] = [];
  private motionStartTimestampMs: number | null = null;
  private dropoutStartTimestampMs: number | null = null;

  /**
   * Xóa toàn bộ bộ đệm cổ tay và mốc bắt đầu chuyển động.
   */
  public clear(): void {
    this.buffer = [];
    this.motionStartTimestampMs = null;
    this.dropoutStartTimestampMs = null;
  }

  /**
   * Lấy bản sao bộ đệm hiện tại (phục vụ kiểm thử hoặc debug).
   */
  public getBuffer(): readonly WristSample[] {
    return [...this.buffer];
  }

  /**
   * Lấy mốc thời gian bắt đầu chuyển động gần nhất (ms) khi tốc độ cổ tay vượt ngưỡng thấp.
   */
  public getMotionStartTimestampMs(): number | null {
    return this.motionStartTimestampMs;
  }

  /**
   * Nạp một khung hình bàn tay chính đã chuẩn hóa và kiểm tra xem có tạo thành cú vuốt hay không.
   */
  public update(
    hand: NormalizedHand | null,
    timestampMs: number,
    params: SwipeParams = DEFAULT_SWIPE_PARAMS,
  ): SwipeDetectionResult {
    // Nếu mất bàn tay, chỉ giữ bộ đệm trong khoảng ngắn MAX_DROPOUT_MS để chịu được nhòe chuyển động;
    // mất dấu lâu hơn sẽ xóa sạch bộ đệm tránh nối nhầm vị trí cũ và mới.
    if (!hand || !Number.isFinite(timestampMs) || hand.handScale <= 0) {
      let note: string | null = null;
      if (Number.isFinite(timestampMs) && this.buffer.length > 0) {
        if (this.dropoutStartTimestampMs === null) {
          this.dropoutStartTimestampMs = timestampMs;
        }
        const lastValid = this.buffer[this.buffer.length - 1];
        if (!lastValid || timestampMs - lastValid.timestampMs > MAX_DROPOUT_MS) {
          this.clear();
          note = "Mất tay > 220ms (đã xóa đệm)";
        } else {
          note = "Mất tay thoáng qua";
        }
      } else {
        this.clear();
      }

      return {
        direction: null,
        instantSpeed: 0,
        normalizedDistance: 0,
        swipeSpeed: 0,
        verticalRatio: 0,
        motionStartTimestampMs: null,
        diagnosticNote: note,
      };
    }

    this.dropoutStartTimestampMs = null;

    const lastSample = this.buffer[this.buffer.length - 1];
    if (lastSample && timestampMs < lastSample.timestampMs) {
      // Nếu timestamp lùi (reset stream), làm mới bộ đệm để tránh dt âm
      this.clear();
    }

    const currentSample: WristSample = {
      timestampMs,
      x: hand.wrist.x,
      y: hand.wrist.y,
      scale: hand.handScale,
    };

    const prevSample = this.buffer[this.buffer.length - 1];
    let instantSpeed = 0;

    if (prevSample) {
      const dtMs = currentSample.timestampMs - prevSample.timestampMs;
      const dtSec = dtMs / 1000;
      const avgScale = (prevSample.scale + currentSample.scale) / 2;

      if (dtSec > 0 && avgScale > 0) {
        const distNorm =
          Math.hypot(currentSample.x - prevSample.x, currentSample.y - prevSample.y) /
          avgScale;
        instantSpeed = distNorm / dtSec;

        // Chặn nhảy cóc khi đổi giữa 2 bàn tay hoặc khi tay biến mất rồi xuất hiện lại quá xa
        const isGapTooLong = dtMs > MAX_DROPOUT_MS;
        const isTeleport =
          distNorm > MAX_SINGLE_STEP_DIST_NORM ||
          (instantSpeed > MAX_TELEPORT_SPEED_SCALE_PER_SEC &&
            distNorm > MAX_TELEPORT_MIN_STEP_DIST_NORM);

        if (isGapTooLong || isTeleport) {
          this.clear();
          this.buffer.push(currentSample);
          return {
            direction: null,
            instantSpeed: 0,
            normalizedDistance: 0,
            swipeSpeed: 0,
            verticalRatio: 0,
            motionStartTimestampMs: null,
            diagnosticNote: isGapTooLong
              ? "Khoảng trống > 220ms"
              : "Chặn nhảy cóc giữa 2 tay",
          };
        }
      }
    }

    // Ghi nhận thời điểm tốc độ cổ tay bắt đầu vượt ngưỡng thấp; reset nếu đứng yên
    const activePrevSample = this.buffer[this.buffer.length - 1];
    if (instantSpeed >= params.motionStartSpeed) {
      if (this.motionStartTimestampMs === null) {
        this.motionStartTimestampMs = activePrevSample
          ? activePrevSample.timestampMs
          : currentSample.timestampMs;
      }
    } else if (activePrevSample) {
      this.motionStartTimestampMs = null;
    }

    this.buffer.push(currentSample);

    // Chỉ giữ lại các mẫu nằm trong cửa sổ swipeWindowMs tính từ hiện tại
    const minTimestamp = timestampMs - params.swipeWindowMs;
    this.buffer = this.buffer.filter((sample) => sample.timestampMs >= minTimestamp);

    if (this.buffer.length < 2) {
      return {
        direction: null,
        instantSpeed,
        normalizedDistance: 0,
        swipeSpeed: 0,
        verticalRatio: 0,
        motionStartTimestampMs: this.motionStartTimestampMs,
        diagnosticNote: "Đang gom mẫu trong cửa sổ",
      };
    }

    let bestDistance = 0;
    let bestSpeed = 0;
    let bestVerticalRatio = 0;
    let bestFailNote: string | null = null;

    // Duyệt từ mẫu cũ nhất trong cửa sổ để tìm đoạn chuyển động đạt đủ cả quãng đường, tốc độ và độ ngang
    for (let i = 0; i <= this.buffer.length - 2; i++) {
      const start = this.buffer[i];
      if (!start) {
        continue;
      }

      const dtMs = currentSample.timestampMs - start.timestampMs;
      if (dtMs < MIN_SWIPE_DURATION_MS) {
        continue;
      }

      const avgScale = (start.scale + currentSample.scale) / 2;
      if (avgScale <= 0) {
        continue;
      }

      const dx = currentSample.x - start.x;
      const dy = currentSample.y - start.y;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      if (absDx === 0) {
        continue;
      }

      const normalizedDistance = absDx / avgScale;
      const swipeSpeed = normalizedDistance / (dtMs / 1000);
      const verticalRatio = absDy / absDx;

      if (normalizedDistance > bestDistance) {
        bestDistance = normalizedDistance;
        bestSpeed = swipeSpeed;
        bestVerticalRatio = verticalRatio;

        const reasons: string[] = [];
        if (normalizedDistance < params.swipeMinDist) {
          reasons.push(`thiếu quãng đường (${normalizedDistance.toFixed(2)}/${params.swipeMinDist})`);
        }
        if (swipeSpeed < params.swipeMinSpeed) {
          reasons.push(`thiếu tốc độ (${swipeSpeed.toFixed(1)}/${params.swipeMinSpeed})`);
        }
        if (verticalRatio > params.maxVerticalRatio) {
          reasons.push(`lệch dọc (${verticalRatio.toFixed(2)}>${params.maxVerticalRatio})`);
        }
        bestFailNote = reasons.length > 0 ? reasons.join(", ") : null;
      }

      const passesDistance = normalizedDistance >= params.swipeMinDist;
      const passesSpeed = swipeSpeed >= params.swipeMinSpeed;
      const passesVertical = verticalRatio <= params.maxVerticalRatio;

      if (passesDistance && passesSpeed && passesVertical) {
        const direction: SwipeDirection = dx > 0 ? "NEXT" : "PREVIOUS";
        const motionStart = this.motionStartTimestampMs ?? start.timestampMs;

        // Xóa bộ đệm sau khi phát lệnh để cùng một cú vuốt không bị kích hoạt lặp ở khung hình kế tiếp
        this.clear();

        return {
          direction,
          instantSpeed,
          normalizedDistance,
          swipeSpeed,
          verticalRatio,
          motionStartTimestampMs: motionStart,
          diagnosticNote: null,
        };
      }
    }

    return {
      direction: null,
      instantSpeed,
      normalizedDistance: bestDistance,
      swipeSpeed: bestSpeed,
      verticalRatio: bestVerticalRatio,
      motionStartTimestampMs: this.motionStartTimestampMs,
      diagnosticNote: bestFailNote,
    };
  }
}
