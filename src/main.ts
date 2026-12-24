import "./style.css";
import { CameraService } from "./camera/CameraService";
import {
  evaluateStaticGestures,
  formatStaticGestureLabelVi,
  type StaticGestureComparison,
} from "./gesture/staticRules";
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
        <p class="subtitle">Bước 5: Nhận diện cử chỉ tĩnh theo quy tắc và đối chiếu nhãn MediaPipe</p>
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

      <label class="device-picker" for="camera-select">
        <span>Thiết bị camera:</span>
        <select id="camera-select">
          <option value="">Webcam mặc định</option>
        </select>
      </label>
    </section>

    <p class="error-banner" id="camera-error" hidden></p>

    <section class="camera-card">
      <div class="camera-stage" id="camera-stage">
        <video id="webcam-video" playsinline muted></video>
        <canvas id="overlay-canvas"></canvas>
        <div class="camera-placeholder" id="camera-placeholder">
          Nhấn <strong>"Bật webcam"</strong> để kiểm tra cử chỉ tĩnh (xòe tay / nắm tay).
        </div>
      </div>

      <div class="telemetry-grid" aria-label="Thông số nhận diện trực tiếp">
        <div class="telemetry-item">
          <span class="telemetry-label">FPS / Độ trễ xử lý</span>
          <strong class="telemetry-value" id="metric-fps">0 FPS | -- ms</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Số bàn tay / handScale chính</span>
          <strong class="telemetry-value" id="metric-hands">0 | -- px</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Cử chỉ tĩnh (Quy tắc)</span>
          <strong class="telemetry-value" id="metric-rule">--</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Nhãn MediaPipe (tay chính)</span>
          <strong class="telemetry-value" id="metric-canned">--</strong>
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
const metricCanned = document.querySelector<HTMLElement>("#metric-canned");

if (
  !startButton ||
  !stopButton ||
  !cameraSelect ||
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
  !metricCanned
) {
  throw new Error("Thiếu phần tử giao diện cần thiết.");
}

const cameraService = new CameraService();
const handTracker = new HandTracker();
const MIN_CONFIDENCE = 0.5;

let animationFrameId: number | null = null;
let lastDetectionTimestamp = 0;
let smoothedDetectionFps = 0;
let smoothedProcMs = 0;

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
  if (!metricFps || !metricHands || !metricRule || !metricCanned) {
    return;
  }

  if (!result) {
    metricFps.textContent = "0 FPS | -- ms";
    metricHands.textContent = "0 | -- px";
    metricRule.textContent = "--";
    metricCanned.textContent = "--";
    return;
  }

  metricFps.textContent = `${Math.round(smoothedDetectionFps)} FPS | ${smoothedProcMs.toFixed(1)} ms`;

  const scaleLabel = primaryHand ? `${Math.round(primaryHand.handScale)} px` : "-- px";
  metricHands.textContent = `${result.hands.length} | ${scaleLabel}`;

  if (!primaryHand || !comparison) {
    metricRule.textContent = "Không có bàn tay";
    metricCanned.textContent = "Không có bàn tay";
    return;
  }

  metricRule.textContent = `${formatStaticGestureLabelVi(comparison.ruleBased.gesture)} (${comparison.ruleBased.extendedCount}/4 ngón)`;

  const mpRaw = comparison.mediaPipe.rawCategory;
  const mpScore = comparison.mediaPipe.score;
  metricCanned.textContent =
    mpRaw && mpScore !== null
      ? `${mpRaw} (${Math.round(mpScore * 100)}%)`
      : "None";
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

  if (ctx) {
    drawHandOverlay(ctx, canvasElement.width, canvasElement.height, trackingResult, {
      detectionFps: smoothedDetectionFps,
      procTimeMs: smoothedProcMs,
      primaryHand,
      staticComparison,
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
    const delegate = await handTracker.init({
      wasmBasePath: "/wasm",
      modelAssetPath: "/models/gesture_recognizer.task",
      numHands: 2,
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
    const info = await cameraService.start(videoElement, {
      width: 1280,
      height: 720,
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

window.addEventListener("beforeunload", () => {
  stopTrackingLoop();
  cameraService.stop();
  handTracker.dispose();
});

void refreshDeviceList();
void initializeModel();
