import { GestureRecognizer } from "@mediapipe/tasks-vision";
import type { EngineState, GestureCommand } from "../gesture/stateMachine";
import {
  formatStaticGestureLabelVi,
  type StaticGestureComparison,
} from "../gesture/staticRules";
import type { HandTrackingResult } from "../tracking/HandTracker";
import type { NormalizedHand } from "../tracking/normalize";

export interface OverlayRenderStats {
  detectionFps: number;
  procTimeMs: number;
  primaryHand: NormalizedHand | null;
  staticComparison: StaticGestureComparison | null;
  engineState: EngineState;
  holdProgress: number;
  cooldownRemainingMs: number;
  lastCommandBadge: GestureCommand | null;
}

/**
 * Vẽ 21 điểm mốc bàn tay, trạng thái máy trạng thái (LOCKED/ARMED), tiến trình giữ tĩnh và lệnh phát ra lên canvas.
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
      ctx.strokeStyle = isPrimary
        ? stats.engineState === "ARMED"
          ? "#22c55e"
          : "#38bdf8"
        : "#94a3b8";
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

      // Vẽ nhãn bàn tay chính hoặc phụ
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
          label = `Chính [${Math.round(stats.primaryHand.handScale)}px] | ${ruleText} | MP: ${mpText}`;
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

  // Nhãn thông số hiệu năng + trạng thái LOCKED/ARMED góc trên trái
  const delegateText = trackingResult?.delegate ?? "--";
  const scaleText = stats.primaryHand ? `${Math.round(stats.primaryHand.handScale)} px` : "--";
  const stateLabel = stats.engineState === "ARMED" ? "ARMED" : "LOCKED";
  const badgeText = `${stateLabel} | ${Math.round(stats.detectionFps)} FPS | ${stats.procTimeMs.toFixed(1)} ms | Scale: ${scaleText} | ${delegateText}`;

  ctx.save();
  ctx.font = "600 15px system-ui, sans-serif";
  const textMetrics = ctx.measureText(badgeText);
  const boxWidth = textMetrics.width + 24;
  ctx.fillStyle =
    stats.engineState === "ARMED"
      ? "rgba(22, 101, 52, 0.85)"
      : "rgba(15, 23, 42, 0.82)";
  ctx.beginPath();
  ctx.roundRect(16, 16, boxWidth, 34, 8);
  ctx.fill();

  ctx.fillStyle = "#f8fafc";
  ctx.fillText(badgeText, 28, 38);
  ctx.restore();

  // Thanh tiến trình giữ cử chỉ tĩnh (xòe tay -> ARMED, nắm tay -> LOCKED)
  if (stats.holdProgress > 0) {
    const barW = 220;
    const barH = 12;
    const barX = 16;
    const barY = 58;
    const holdText =
      stats.engineState === "LOCKED"
        ? "Đang giữ xòe tay để kích hoạt..."
        : "Đang giữ nắm tay để khóa...";

    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 38, 8);
    ctx.fill();

    ctx.font = "600 12px system-ui, sans-serif";
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(holdText, barX + 10, barY + 16);

    ctx.fillStyle = "rgba(148, 163, 184, 0.35)";
    ctx.beginPath();
    ctx.roundRect(barX + 10, barY + 22, barW - 20, barH - 4, 4);
    ctx.fill();

    ctx.fillStyle = stats.engineState === "LOCKED" ? "#22c55e" : "#f59e0b";
    ctx.beginPath();
    ctx.roundRect(
      barX + 10,
      barY + 22,
      Math.max(6, (barW - 20) * stats.holdProgress),
      barH - 4,
      4,
    );
    ctx.fill();
    ctx.restore();
  }

  // Thông báo lệnh vừa phát ra ở góc trên phải
  if (stats.lastCommandBadge) {
    const commandLabels: Record<GestureCommand, string> = {
      NEXT: "VUỐT PHẢI → NEXT",
      PREVIOUS: "← VUỐT TRÁI (PREVIOUS)",
      ARM: "ĐÃ KÍCH HOẠT (ARMED)",
      LOCK: "ĐÃ KHÓA (LOCKED)",
    };
    const badgeColor: Record<GestureCommand, string> = {
      NEXT: "rgba(22, 163, 74, 0.92)",
      PREVIOUS: "rgba(37, 99, 235, 0.92)",
      ARM: "rgba(5, 150, 105, 0.92)",
      LOCK: "rgba(100, 116, 139, 0.92)",
    };
    const text = commandLabels[stats.lastCommandBadge];
    ctx.save();
    ctx.font = "700 15px system-ui, sans-serif";
    const textWidth = ctx.measureText(text).width;
    const boxW = textWidth + 24;
    ctx.fillStyle = badgeColor[stats.lastCommandBadge];
    ctx.beginPath();
    ctx.roundRect(width - boxW - 16, 16, boxW, 34, 8);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, width - boxW - 4, 38);
    ctx.restore();
  } else if (stats.cooldownRemainingMs > 0) {
    const cdText = `Nghỉ cooldown: ${(stats.cooldownRemainingMs / 1000).toFixed(1)}s`;
    ctx.save();
    ctx.font = "600 14px system-ui, sans-serif";
    const textWidth = ctx.measureText(cdText).width;
    const boxW = textWidth + 20;
    ctx.fillStyle = "rgba(217, 119, 6, 0.88)";
    ctx.beginPath();
    ctx.roundRect(width - boxW - 16, 16, boxW, 32, 8);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.fillText(cdText, width - boxW - 6, 37);
    ctx.restore();
  }
}
