import { GestureRecognizer } from "@mediapipe/tasks-vision";
import {
  formatStaticGestureLabelVi,
  type StaticGestureComparison,
} from "../gesture/staticRules";
import type { SwipeDirection } from "../gesture/swipeDetector";
import type { HandTrackingResult } from "../tracking/HandTracker";
import type { NormalizedHand } from "../tracking/normalize";

export interface OverlayRenderStats {
  detectionFps: number;
  procTimeMs: number;
  primaryHand: NormalizedHand | null;
  staticComparison: StaticGestureComparison | null;
  lastSwipeLabel: SwipeDirection | null;
}

/**
 * Vẽ 21 điểm mốc bàn tay, các đoạn nối xương, thông số FPS, handScale, cử chỉ tĩnh và hướng vuốt lên canvas.
 * Áp dụng công thức lật gương x' = 1 - x để khớp với thẻ <video> đang lật CSS.
 */
export function drawHandOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  trackingResult: HandTrackingResult | null,
  stats: OverlayRenderStats,
): void {
  ctx.clearRect(0, 0, width, height);

  // Vẽ đường trục dọc ở giữa khung hình để hỗ trợ căn vị trí tay
  ctx.save();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(width / 2, 16);
  ctx.lineTo(width / 2, height - 16);
  ctx.stroke();
  ctx.restore();

  const primaryIndex = stats.primaryHand?.handIndex ?? null;

  if (trackingResult) {
    trackingResult.hands.forEach((hand, handIndex) => {
      const isPrimary = primaryIndex === handIndex;
      const points = hand.landmarks.map((lm) => ({
        x: (1 - lm.x) * width,
        y: lm.y * height,
      }));

      // Vẽ các đoạn nối xương; làm nổi bật bàn tay chính có handScale lớn nhất
      ctx.save();
      ctx.globalAlpha = isPrimary ? 1 : 0.45;
      ctx.strokeStyle = isPrimary ? "#38bdf8" : "#94a3b8";
      ctx.lineWidth = isPrimary ? 3 : 2;
      ctx.lineCap = "round";

      for (const connection of GestureRecognizer.HAND_CONNECTIONS) {
        const start = points[connection.start];
        const end = points[connection.end];
        if (!start || !end) {
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
      }

      // Vẽ 21 điểm mốc; đánh dấu nổi bật điểm 0 (cổ tay) và điểm 9 (gốc ngón giữa)
      points.forEach((pt, idx) => {
        const isReferencePoint = idx === 0 || idx === 9;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isReferencePoint ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = isReferencePoint ? "#f43f5e" : isPrimary ? "#22c55e" : "#cbd5e1";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      });

      // Vẽ nhãn bàn tay chính (hiển thị cả rule-based lẫn nhãn MediaPipe) hoặc phụ
      const wrist = points[0];
      if (wrist) {
        const mpText = hand.cannedGesture
          ? `${hand.cannedGesture.categoryName} (${Math.round(hand.cannedGesture.score * 100)}%)`
          : "None";

        let label = `Phụ #${handIndex + 1} (bỏ qua): ${mpText}`;
        if (isPrimary && stats.primaryHand) {
          const ruleText = stats.staticComparison
            ? `${formatStaticGestureLabelVi(stats.staticComparison.ruleBased.gesture)} (${stats.staticComparison.ruleBased.extendedCount}/4)`
            : "--";
          label = `Chính [${Math.round(stats.primaryHand.handScale)}px] | Quy tắc: ${ruleText} | MP: ${mpText}`;
        }

        ctx.font = "600 14px system-ui, sans-serif";
        const textWidth = ctx.measureText(label).width;
        const boxW = textWidth + 16;
        const boxH = 26;
        const boxX = Math.min(Math.max(8, wrist.x - boxW / 2), width - boxW - 8);
        const boxY = Math.min(Math.max(8, wrist.y + 14), height - boxH - 8);

        ctx.fillStyle = isPrimary ? "rgba(15, 23, 42, 0.86)" : "rgba(51, 65, 85, 0.72)";
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, 6);
        ctx.fill();

        ctx.fillStyle = "#f8fafc";
        ctx.fillText(label, boxX + 8, boxY + 18);
      }
      ctx.restore();
    });
  }

  // Nhãn thông số hiệu năng góc trên trái
  const delegateText = trackingResult?.delegate ?? "--";
  const scaleText = stats.primaryHand ? `${Math.round(stats.primaryHand.handScale)} px` : "--";
  const badgeText = `Lật gương: BẬT | ${width}×${height} | ${Math.round(stats.detectionFps)} FPS | ${stats.procTimeMs.toFixed(1)} ms | Scale: ${scaleText} | ${delegateText}`;

  ctx.save();
  ctx.font = "600 15px system-ui, sans-serif";
  const textMetrics = ctx.measureText(badgeText);
  const boxWidth = textMetrics.width + 24;
  ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
  ctx.beginPath();
  ctx.roundRect(16, 16, boxWidth, 34, 8);
  ctx.fill();

  ctx.fillStyle = "#f8fafc";
  ctx.fillText(badgeText, 28, 38);
  ctx.restore();

  // Hiển thị thông báo vuốt vừa nhận diện ở góc trên phải
  if (stats.lastSwipeLabel) {
    const swipeText =
      stats.lastSwipeLabel === "NEXT" ? "VUỐT PHẢI → NEXT" : "← VUỐT TRÁI (PREVIOUS)";
    ctx.save();
    ctx.font = "700 16px system-ui, sans-serif";
    const textWidth = ctx.measureText(swipeText).width;
    const boxW = textWidth + 24;
    ctx.fillStyle =
      stats.lastSwipeLabel === "NEXT"
        ? "rgba(22, 163, 74, 0.9)"
        : "rgba(37, 99, 235, 0.9)";
    ctx.beginPath();
    ctx.roundRect(width - boxW - 16, 16, boxW, 36, 8);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.fillText(swipeText, width - boxW - 4, 40);
    ctx.restore();
  }
}
