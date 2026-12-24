import "./style.css";
import { CameraService } from "./camera/CameraService";
import {
  evaluateStaticGestures,
  formatStaticGestureLabelVi,
  type StaticGestureComparison,
} from "./gesture/staticRules";
import {
  DEFAULT_SWIPE_PARAMS,
  SwipeDetector,
  type SwipeDirection,
  type SwipeParams,
} from "./gesture/swipeDetector";
import { HandTracker, type HandTrackingResult } from "./tracking/HandTracker";
import { selectPrimaryHand, type NormalizedHand } from "./tracking/normalize";
import { drawHandOverlay } from "./ui/handOverlay";

const appElement = document.querySelector<HTMLDivElement>("#app");

if (!appElement) {
  throw new Error("Không tìm thấy phần tử gốc #app trong index.html.");
}

appElement.innerHTML = `
  <main class="app-shell">
    <header class="app-header">
      <div>
        <h1>Điều khiển trình chiếu bằng cử chỉ tay (MediaPipe)</h1>
        <p class="subtitle">Bước 6: Phát hiện cử chỉ vuốt ngang (NEXT / PREVIOUS) bằng cửa sổ trượt cổ tay</p>
      </div>
      <div class="status-group">
        <div class="status-pill" id="model-status" data-state="loading">
          Đang tải mô hình MediaPipe...
        </div>
        <div class="status-pill" id="camera-status" data-state="idle">
          Chưa bật webcam
        </div>
      </div>
    </header>

    <section class="toolbar" aria-label="Điều khiển webcam">
      <div class="toolbar-group">
        <button type="button" id="btn-start-camera" class="btn btn-primary" disabled>
          Bật webcam
        </button>
        <button type="button" id="btn-stop-camera" class="btn btn-secondary" disabled>
          Tắt webcam
        </button>
      </div>

      <div class="toolbar-controls">
        <label class="device-picker" for="num-hands-select">
          <span>Theo dõi:</span>
          <select id="num-hands-select">
            <option value="1" selected>1 tay (FPS cao hơn)</option>
            <option value="2">2 tay (lọc nhiều người)</option>
          </select>
        </label>

        <label class="device-picker" for="swipe-preset-select">
          <span>Ngưỡng vuốt:</span>
          <select id="swipe-preset-select">
            <option value="tuned" selected>Nhạy hơn cho ~10-15 FPS (550ms | 1.6 | 3.2)</option>
            <option value="spec">Khởi đầu đề tài (400ms | 2.5 | 5.0)</option>
          </select>
        </label>

        <label class="device-picker" for="resolution-select">
          <span>Độ phân giải:</span>
          <select id="resolution-select">
            <option value="640x480" selected>640×480 (FPS cao - ít nhòe)</option>
            <option value="1280x720">1280×720 (HD)</option>
          </select>
        </label>

        <label class="device-picker" for="camera-select">
          <span>Camera:</span>
          <select id="camera-select">
            <option value="">Webcam mặc định</option>
          </select>
        </label>
      </div>
    </section>

    <p class="error-banner" id="camera-error" hidden></p>

    <section class="camera-card">
      <div class="camera-stage" id="camera-stage">
        <video id="webcam-video" playsinline muted></video>
        <canvas id="overlay-canvas"></canvas>
        <div class="camera-placeholder" id="camera-placeholder">
          Nhấn <strong>"Bật webcam"</strong> để thử vuốt sang phải (NEXT) hoặc sang trái (PREVIOUS).
        </div>
      </div>

      <div class="telemetry-grid" aria-label="Thông số nhận diện trực tiếp">
        <div class="telemetry-item">
          <span class="telemetry-label">FPS / Độ trễ xử lý</span>
          <strong class="telemetry-value" id="metric-fps">0 FPS | -- ms</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Bàn tay / handScale chính</span>
          <strong class="telemetry-value" id="metric-hands">0 | -- px</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Cử chỉ tĩnh (Quy tắc / MP)</span>
          <strong class="telemetry-value" id="metric-rule">--</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Vuốt gần nhất / Chẩn đoán cửa sổ</span>
          <strong class="telemetry-value" id="metric-swipe">Chưa có | dist 0.0/2.5</strong>
        </div>
      </div>

      <div class="camera-meta" id="camera-meta">
        <span>Độ phân giải: --</span>
        <span>Thiết bị: --</span>
        <span>Xử lý 100% cục bộ trên trình duyệt (không gửi dữ liệu lên máy chủ)</span>
      </div>
    </section>
  </main>
`;

const startButton = document.querySelector<HTMLButtonElement>("#btn-start-camera");
const stopButton = document.querySelector<HTMLButtonElement>("#btn-stop-camera");
const cameraSelect = document.querySelector<HTMLSelectElement>("#camera-select");
const resolutionSelect = document.querySelector<HTMLSelectElement>("#resolution-select");
const numHandsSelect = document.querySelector<HTMLSelectElement>("#num-hands-select");
const swipePresetSelect = document.querySelector<HTMLSelectElement>("#swipe-preset-select");
const modelStatusBadge = document.querySelector<HTMLDivElement>("#model-status");
const cameraStatusBadge = document.querySelector<HTMLDivElement>("#camera-status");
const errorBanner = document.querySelector<HTMLParagraphElement>("#camera-error");
const cameraStage = document.querySelector<HTMLDivElement>("#camera-stage");
const videoElement = document.querySelector<HTMLVideoElement>("#webcam-video");
const canvasElement = document.querySelector<HTMLCanvasElement>("#overlay-canvas");
const placeholderElement = document.querySelector<HTMLDivElement>("#camera-placeholder");
const cameraMetaElement = document.querySelector<HTMLDivElement>("#camera-meta");
const metricFps = document.querySelector<HTMLElement>("#metric-fps");
const metricHands = document.querySelector<HTMLElement>("#metric-hands");
const metricRule = document.querySelector<HTMLElement>("#metric-rule");
const metricSwipe = document.querySelector<HTMLElement>("#metric-swipe");

if (
  !startButton ||
  !stopButton ||
  !cameraSelect ||
  !resolutionSelect ||
  !numHandsSelect ||
  !swipePresetSelect ||
  !modelStatusBadge ||
  !cameraStatusBadge ||
  !errorBanner ||
  !cameraStage ||
  !videoElement ||
  !canvasElement ||
  !placeholderElement ||
  !cameraMetaElement ||
  !metricFps ||
  !metricHands ||
  !metricRule ||
  !metricSwipe
) {
  throw new Error("Thiếu phần tử giao diện cần thiết.");
}

const cameraService = new CameraService();
const handTracker = new HandTracker();
const swipeDetector = new SwipeDetector();
const MIN_CONFIDENCE = 0.5;
const SWIPE_BADGE_TTL_MS = 1200;
const TUNED_SWIPE_PARAMS: SwipeParams = {
  swipeWindowMs: 550,
  swipeMinDist: 1.6,
  swipeMinSpeed: 3.2,
  maxVerticalRatio: 0.5,
  motionStartSpeed: 0.8,
};

function getActiveSwipeParams(): SwipeParams {
  return swipePresetSelect?.value === "spec"
    ? DEFAULT_SWIPE_PARAMS
    : TUNED_SWIPE_PARAMS;
}

let animationFrameId: number | null = null;
let lastDetectionTimestamp = 0;
let smoothedDetectionFps = 0;
let smoothedProcMs = 0;
let lastSwipeLabel: SwipeDirection | null = null;
let lastSwipeTimestamp = 0;
let lastSwipeCount = 0;
let peakInstantSpeed = 0;
let peakSpeedTimestamp = 0;
let peakWindowDist = 0;
let peakWindowDistTimestamp = 0;
let lastDiagnosticNote: string | null = null;

function setPill(
  el: HTMLDivElement | null,
  text: string,
  state: "idle" | "loading" | "active" | "error",
): void {
  if (!el) return;
  el.textContent = text;
  el.dataset.state = state;
}

function showError(message: string | null): void {
  if (!errorBanner) return;
  if (!message) {
    errorBanner.hidden = true;
    errorBanner.textContent = "";
    return;
  }
  errorBanner.hidden = false;
  errorBanner.textContent = message;
}

function syncCanvasSize(video: HTMLVideoElement, canvas: HTMLCanvasElement): void {
  if (video.videoWidth === 0 || video.videoHeight === 0) {
    return;
  }
  if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }
  if (cameraStage) {
    cameraStage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  }
}

function updateTelemetryUI(
  result: HandTrackingResult | null,
  primaryHand: NormalizedHand | null,
  comparison: StaticGestureComparison | null,
): void {
  if (!metricFps || !metricHands || !metricRule || !metricSwipe) {
    return;
  }

  if (!result) {
    metricFps.textContent = "0 FPS | -- ms";
    metricHands.textContent = "0 | -- px";
    metricRule.textContent = "--";
    metricSwipe.textContent = "Chưa có | 0.0 scale/s";
    return;
  }

  metricFps.textContent = `${Math.round(smoothedDetectionFps)} FPS | ${smoothedProcMs.toFixed(1)} ms`;

  const scaleLabel = primaryHand ? `${Math.round(primaryHand.handScale)} px` : "-- px";
  metricHands.textContent = `${result.hands.length} | ${scaleLabel}`;

  if (!primaryHand || !comparison) {
    metricRule.textContent = "Không có bàn tay";
  } else {
    const mpRaw = comparison.mediaPipe.rawCategory ?? "None";
    metricRule.textContent = `${formatStaticGestureLabelVi(comparison.ruleBased.gesture)} | MP: ${mpRaw}`;
  }

  const activeParams = getActiveSwipeParams();
  const swipeText = lastSwipeLabel ? `${lastSwipeLabel} (#${lastSwipeCount})` : "Chưa có";
  const detailText = `dist ${peakWindowDist.toFixed(2)}/${activeParams.swipeMinDist} | đỉnh ${peakInstantSpeed.toFixed(1)}/${activeParams.swipeMinSpeed} s/s${lastDiagnosticNote ? ` (${lastDiagnosticNote})` : ""}`;
  metricSwipe.textContent = `${swipeText} | ${detailText}`;
}

function trackingLoop(now: number): void {
  if (!cameraService.isRunning() || !videoElement || !canvasElement) {
    animationFrameId = null;
    return;
  }

  syncCanvasSize(videoElement, canvasElement);
  const ctx = canvasElement.getContext("2d");

  let trackingResult: HandTrackingResult | null = null;
  if (handTracker.isReady()) {
    try {
      trackingResult = handTracker.detectForVideo(videoElement, now);
    } catch (error) {
      console.error("Lỗi nhận diện khung hình:", error);
    }
  }

  const primaryHand =
    trackingResult && canvasElement.width > 0 && canvasElement.height > 0
      ? selectPrimaryHand(
          trackingResult.hands,
          canvasElement.width,
          canvasElement.height,
        )
      : null;

  const staticComparison = primaryHand
    ? evaluateStaticGestures(primaryHand, MIN_CONFIDENCE)
    : null;

  if (trackingResult && trackingResult.isNewFrame) {
    if (lastDetectionTimestamp > 0) {
      const deltaMs = now - lastDetectionTimestamp;
      if (deltaMs > 0) {
        const instantFps = 1000 / deltaMs;
        smoothedDetectionFps =
          smoothedDetectionFps === 0
            ? instantFps
            : smoothedDetectionFps * 0.85 + instantFps * 0.15;
      }
    }
    lastDetectionTimestamp = now;

    smoothedProcMs =
      smoothedProcMs === 0
        ? trackingResult.procTimeMs
        : smoothedProcMs * 0.85 + trackingResult.procTimeMs * 0.15;

    const swipeResult = swipeDetector.update(primaryHand, now, getActiveSwipeParams());
    if (now - peakSpeedTimestamp > 2000 || swipeResult.instantSpeed >= peakInstantSpeed) {
      peakInstantSpeed =
        now - peakSpeedTimestamp > 2000
          ? swipeResult.instantSpeed
          : Math.max(peakInstantSpeed, swipeResult.instantSpeed);
      if (swipeResult.instantSpeed >= peakInstantSpeed) {
        peakSpeedTimestamp = now;
      }
    }
    if (now - peakWindowDistTimestamp > 2000 || swipeResult.normalizedDistance >= peakWindowDist) {
      peakWindowDist =
        now - peakWindowDistTimestamp > 2000
          ? swipeResult.normalizedDistance
          : Math.max(peakWindowDist, swipeResult.normalizedDistance);
      if (swipeResult.normalizedDistance >= peakWindowDist) {
        peakWindowDistTimestamp = now;
      }
    }
    if (swipeResult.normalizedDistance >= 0.4 && swipeResult.diagnosticNote) {
      lastDiagnosticNote = swipeResult.diagnosticNote;
    }
    if (swipeResult.direction) {
      lastSwipeLabel = swipeResult.direction;
      lastSwipeTimestamp = now;
      lastSwipeCount += 1;
      lastDiagnosticNote = "Đạt ngưỡng!";
    }
  }

  const visibleSwipeBadge =
    lastSwipeLabel && now - lastSwipeTimestamp <= SWIPE_BADGE_TTL_MS
      ? lastSwipeLabel
      : null;

  if (ctx) {
    drawHandOverlay(ctx, canvasElement.width, canvasElement.height, trackingResult, {
      detectionFps: smoothedDetectionFps,
      procTimeMs: smoothedProcMs,
      primaryHand,
      staticComparison,
      lastSwipeLabel: visibleSwipeBadge,
    });
  }

  updateTelemetryUI(trackingResult, primaryHand, staticComparison);
  animationFrameId = window.requestAnimationFrame(trackingLoop);
}

function stopTrackingLoop(): void {
  if (animationFrameId !== null) {
    window.cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
  lastDetectionTimestamp = 0;
  smoothedDetectionFps = 0;
  smoothedProcMs = 0;
  lastSwipeLabel = null;
  lastSwipeTimestamp = 0;
  lastSwipeCount = 0;
  peakInstantSpeed = 0;
  peakSpeedTimestamp = 0;
  peakWindowDist = 0;
  peakWindowDistTimestamp = 0;
  lastDiagnosticNote = null;
  swipeDetector.clear();
  handTracker.resetFrameState();
  updateTelemetryUI(null, null, null);

  if (canvasElement) {
    const ctx = canvasElement.getContext("2d");
    ctx?.clearRect(0, 0, canvasElement.width, canvasElement.height);
  }
}

async function refreshDeviceList(selectedId?: string): Promise<void> {
  if (!cameraSelect) return;
  const devices = await cameraService.listVideoDevices();
  const currentValue = selectedId ?? cameraSelect.value;

  cameraSelect.innerHTML = `<option value="">Webcam mặc định</option>`;
  devices.forEach((device, index) => {
    const option = document.createElement("option");
    option.value = device.deviceId;
    option.textContent = device.label || `Camera ${index + 1}`;
    cameraSelect.appendChild(option);
  });

  if (currentValue) {
    cameraSelect.value = currentValue;
  }
}

async function initializeModel(): Promise<void> {
  setPill(modelStatusBadge, "Đang tải mô hình MediaPipe...", "loading");
  try {
    const selectedNumHands = Number(numHandsSelect?.value || "1") === 2 ? 2 : 1;
    const delegate = await handTracker.init({
      wasmBasePath: "/wasm",
      modelAssetPath: "/models/gesture_recognizer.task",
      numHands: selectedNumHands,
      minConfidence: MIN_CONFIDENCE,
    });
    setPill(modelStatusBadge, `Mô hình sẵn sàng (${delegate})`, "active");
    if (startButton) {
      startButton.disabled = false;
    }
  } catch (error) {
    setPill(modelStatusBadge, "Lỗi tải mô hình MediaPipe", "error");
    const detail = error instanceof Error ? error.message : String(error);
    showError(
      `Không thể khởi tạo MediaPipe GestureRecognizer (${detail}). Hãy kiểm tra đã chạy "npm run setup:mediapipe" để có tệp trong public/wasm và public/models chưa.`,
    );
  }
}

async function handleStartCamera(): Promise<void> {
  if (!videoElement || !startButton || !stopButton || !placeholderElement || !cameraMetaElement) {
    return;
  }

  showError(null);
  setPill(cameraStatusBadge, "Đang mở webcam...", "loading");
  startButton.disabled = true;

  try {
    const selectedDeviceId = cameraSelect?.value || undefined;
    const [resW, resH] = (resolutionSelect?.value || "640x480")
      .split("x")
      .map((val) => Number(val));
    const info = await cameraService.start(videoElement, {
      width: resW || 640,
      height: resH || 480,
      frameRate: 30,
      deviceId: selectedDeviceId,
    });

    await refreshDeviceList(selectedDeviceId);

    placeholderElement.hidden = true;
    stopButton.disabled = false;
    setPill(cameraStatusBadge, "Webcam đang hoạt động", "active");

    const fpsLabel = info.frameRate ? `${Math.round(info.frameRate)} FPS` : "--";
    cameraMetaElement.innerHTML = `
      <span>Độ phân giải: <strong>${info.width}×${info.height}</strong> (${fpsLabel})</span>
      <span>Thiết bị: <strong>${info.deviceLabel}</strong></span>
      <span>Xử lý 100% cục bộ trên trình duyệt</span>
    `;

    stopTrackingLoop();
    animationFrameId = window.requestAnimationFrame(trackingLoop);
  } catch (error) {
    stopTrackingLoop();
    placeholderElement.hidden = false;
    startButton.disabled = !handTracker.isReady();
    stopButton.disabled = true;
    setPill(cameraStatusBadge, "Lỗi mở webcam", "error");
    showError(error instanceof Error ? error.message : "Không thể khởi động webcam.");
  }
}

function handleStopCamera(): void {
  stopTrackingLoop();
  cameraService.stop();

  if (placeholderElement) {
    placeholderElement.hidden = false;
  }
  if (startButton) {
    startButton.disabled = !handTracker.isReady();
  }
  if (stopButton) {
    stopButton.disabled = true;
  }
  if (cameraMetaElement) {
    cameraMetaElement.innerHTML = `
      <span>Độ phân giải: --</span>
      <span>Thiết bị: --</span>
      <span>Xử lý 100% cục bộ trên trình duyệt (không gửi dữ liệu lên máy chủ)</span>
    `;
  }
  showError(null);
  setPill(cameraStatusBadge, "Đã tắt webcam", "idle");
}

startButton.addEventListener("click", () => {
  void handleStartCamera();
});

stopButton.addEventListener("click", () => {
  handleStopCamera();
});

cameraSelect.addEventListener("change", () => {
  if (cameraService.isRunning()) {
    void handleStartCamera();
  }
});

resolutionSelect.addEventListener("change", () => {
  if (cameraService.isRunning()) {
    void handleStartCamera();
  }
});

numHandsSelect.addEventListener("change", () => {
  const numHands = Number(numHandsSelect.value) === 2 ? 2 : 1;
  void handTracker.setNumHands(numHands);
});

swipePresetSelect.addEventListener("change", () => {
  swipeDetector.clear();
  peakWindowDist = 0;
  peakInstantSpeed = 0;
  lastDiagnosticNote = null;
});

window.addEventListener("beforeunload", () => {
  stopTrackingLoop();
  cameraService.stop();
  handTracker.dispose();
});

void refreshDeviceList();
void initializeModel();
