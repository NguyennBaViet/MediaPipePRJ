import { GestureRecognizer } from "@mediapipe/tasks-vision";
import type { HandTrackingResult } from "../tracking/HandTracker";

export interface OverlayRenderStats {
  detectionFps: number;
  procTimeMs: number;
}

/**
 * Vẽ 21 điểm mốc bàn tay, các đoạn nối xương, thông số FPS và nhãn có sẵn lên canvas.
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

  if (trackingResult) {
    trackingResult.hands.forEach((hand, handIndex) => {
      const points = hand.landmarks.map((lm) => ({
        x: (1 - lm.x) * width,
        y: lm.y * height,
      }));

      // Vẽ các đoạn nối xương theo định nghĩa chính thức của MediaPipe
      ctx.save();
      ctx.strokeStyle = handIndex === 0 ? "#38bdf8" : "#f59e0b";
      ctx.lineWidth = 3;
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
      ctx.restore();

      // Vẽ 21 điểm mốc; đánh dấu nổi bật điểm 0 (cổ tay) và điểm 9 (gốc ngón giữa)
      ctx.save();
      points.forEach((pt, idx) => {
        const isReferencePoint = idx === 0 || idx === 9;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isReferencePoint ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = isReferencePoint ? "#f43f5e" : "#22c55e";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      });
      ctx.restore();

      // Vẽ nhãn cử chỉ có sẵn của MediaPipe gần cổ tay
      const wrist = points[0];
      if (wrist) {
        const gestureText = hand.cannedGesture
          ? `${hand.cannedGesture.categoryName} (${Math.round(hand.cannedGesture.score * 100)}%)`
          : "None";
        const label = `Tay #${handIndex + 1}: ${gestureText}`;

        ctx.save();
        ctx.font = "600 14px system-ui, sans-serif";
        const textWidth = ctx.measureText(label).width;
        const boxW = textWidth + 16;
        const boxH = 26;
        const boxX = Math.min(Math.max(8, wrist.x - boxW / 2), width - boxW - 8);
        const boxY = Math.min(Math.max(8, wrist.y + 14), height - boxH - 8);

        ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, 6);
        ctx.fill();

        ctx.fillStyle = "#f8fafc";
        ctx.fillText(label, boxX + 8, boxY + 18);
        ctx.restore();
      }
    });
  }

  // Nhãn thông số hiệu năng góc trên trái
  const delegateText = trackingResult?.delegate ?? "--";
  const badgeText = `Lật gương: BẬT | ${width}×${height} | ${Math.round(stats.detectionFps)} FPS | ${stats.procTimeMs.toFixed(1)} ms | ${delegateText}`;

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
}
