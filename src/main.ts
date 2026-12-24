import "./style.css";
import { CameraService } from "./camera/CameraService";
import {
  DEFAULT_GESTURE_PARAMS,
  RESPONSIVE_GESTURE_PARAMS,
  type GestureParams,
} from "./gesture/params";
import {
  formatEngineStateVi,
  GestureEngine,
  type GestureCommand,
  type GestureEvent,
} from "./gesture/stateMachine";
import { formatStaticGestureLabelVi } from "./gesture/staticRules";
import { HandTracker, type HandTrackingResult } from "./tracking/HandTracker";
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
        <p class="subtitle">Bước 7: Máy trạng thái LOCKED ↔ ARMED, giữ tĩnh holdMs, cooldown và tự khóa</p>
      </div>
      <div class="status-group">
        <div class="status-pill" id="engine-state-pill" data-state="locked">
          ĐANG KHÓA (LOCKED)
        </div>
        <div class="status-pill" id="model-status" data-state="loading">
          Đang tải mô hình MediaPipe...
        </div>
        <div class="status-pill" id="camera-status" data-state="idle">
          Chưa bật webcam
        </div>
      </div>
    </header>

    <section class="toolbar" aria-label="Điều khiển webcam và trạng thái">
      <div class="toolbar-group">
        <button type="button" id="btn-start-camera" class="btn btn-primary" disabled>
          Bật webcam
        </button>
        <button type="button" id="btn-stop-camera" class="btn btn-secondary" disabled>
          Tắt webcam
        </button>
        <button type="button" id="btn-toggle-lock" class="btn btn-warning" title="Phím tắt: L">
          Mở khóa thủ công (L)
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
          <span>Bộ tham số:</span>
          <select id="swipe-preset-select">
            <option value="tuned" selected>Nhạy hơn (550ms | 1.6 | 3.2 | 0.4)</option>
            <option value="spec">Khởi đầu (400ms | 2.5 | 5.0 | 0.5)</option>
          </select>
        </label>

        <label class="device-picker" for="resolution-select">
          <span>Độ phân giải:</span>
          <select id="resolution-select">
            <option value="640x480" selected>640×480 (FPS cao)</option>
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
          Nhấn <strong>"Bật webcam"</strong> → Xòe tay 0,3s để mở khóa (ARMED) → Vuốt phải/trái → Nắm tay 0,3s để khóa.
        </div>
      </div>

      <div class="telemetry-grid" aria-label="Thông số máy trạng thái và nhận diện">
        <div class="telemetry-item">
          <span class="telemetry-label">FPS / Độ trễ xử lý</span>
          <strong class="telemetry-value" id="metric-fps">0 FPS | -- ms</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Trạng thái / Tự khóa còn lại</span>
          <strong class="telemetry-value" id="metric-state">LOCKED | --</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Cử chỉ tĩnh (Quy tắc / MP)</span>
          <strong class="telemetry-value" id="metric-rule">--</strong>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Lệnh gần nhất / Cooldown</span>
          <strong class="telemetry-value" id="metric-command">Chưa có | 0.0 s</strong>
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
const toggleLockButton = document.querySelector<HTMLButtonElement>("#btn-toggle-lock");
const cameraSelect = document.querySelector<HTMLSelectElement>("#camera-select");
const resolutionSelect = document.querySelector<HTMLSelectElement>("#resolution-select");
const numHandsSelect = document.querySelector<HTMLSelectElement>("#num-hands-select");
const swipePresetSelect = document.querySelector<HTMLSelectElement>("#swipe-preset-select");
const engineStatePill = document.querySelector<HTMLDivElement>("#engine-state-pill");
const modelStatusBadge = document.querySelector<HTMLDivElement>("#model-status");
const cameraStatusBadge = document.querySelector<HTMLDivElement>("#camera-status");
const errorBanner = document.querySelector<HTMLParagraphElement>("#camera-error");
const cameraStage = document.querySelector<HTMLDivElement>("#camera-stage");
const videoElement = document.querySelector<HTMLVideoElement>("#webcam-video");
const canvasElement = document.querySelector<HTMLCanvasElement>("#overlay-canvas");
const placeholderElement = document.querySelector<HTMLDivElement>("#camera-placeholder");
const cameraMetaElement = document.querySelector<HTMLDivElement>("#camera-meta");
const metricFps = document.querySelector<HTMLElement>("#metric-fps");
const metricState = document.querySelector<HTMLElement>("#metric-state");
const metricRule = document.querySelector<HTMLElement>("#metric-rule");
const metricCommand = document.querySelector<HTMLElement>("#metric-command");

if (
  !startButton ||
  !stopButton ||
  !toggleLockButton ||
  !cameraSelect ||
  !resolutionSelect ||
  !numHandsSelect ||
  !swipePresetSelect ||
  !engineStatePill ||
  !modelStatusBadge ||
  !cameraStatusBadge ||
  !errorBanner ||
  !cameraStage ||
  !videoElement ||
  !canvasElement ||
  !placeholderElement ||
  !cameraMetaElement ||
  !metricFps ||
  !metricState ||
  !metricRule ||
  !metricCommand
) {
  throw new Error("Thiếu phần tử giao diện cần thiết.");
}

const cameraService = new CameraService();
const handTracker = new HandTracker();

function getPresetParams(): GestureParams {
  return swipePresetSelect?.value === "spec"
    ? DEFAULT_GESTURE_PARAMS
    : RESPONSIVE_GESTURE_PARAMS;
}

const gestureEngine = new GestureEngine(getPresetParams(), "LOCKED");
const COMMAND_BADGE_TTL_MS = 1200;

let animationFrameId: number | null = null;
let lastDetectionTimestamp = 0;
let smoothedDetectionFps = 0;
let smoothedProcMs = 0;
let lastCommandEvent: GestureEvent | null = null;
let lastCommandUiTimestamp = 0;
let commandCount = 0;

gestureEngine.onEvent((event) => {
  lastCommandEvent = event;
  lastCommandUiTimestamp = performance.now();
  commandCount += 1;
  syncEngineStateUI();
});

function syncEngineStateUI(): void {
  const state = gestureEngine.getState();
  if (engineStatePill) {
    engineStatePill.textContent = formatEngineStateVi(state);
    engineStatePill.dataset.state = state === "ARMED" ? "armed" : "locked";
  }
  if (toggleLockButton) {
    toggleLockButton.textContent =
      state === "ARMED" ? "Khóa thủ công (L)" : "Mở khóa thủ công (L)";
  }
}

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
  trackingResult: HandTrackingResult | null,
  cooldownRemainingMs: number,
  autoLockRemainingMs: number | null,
  ruleText: string,
  mpText: string,
): void {
  if (!metricFps || !metricState || !metricRule || !metricCommand) {
    return;
  }

  if (!trackingResult) {
    metricFps.textContent = "0 FPS | -- ms";
  } else {
    metricFps.textContent = `${Math.round(smoothedDetectionFps)} FPS | ${smoothedProcMs.toFixed(1)} ms`;
  }

  const state = gestureEngine.getState();
  const autoLockLabel =
    state === "ARMED" && autoLockRemainingMs !== null
      ? `${(autoLockRemainingMs / 1000).toFixed(1)}s`
      : "--";
  metricState.textContent = `${state} | Tự khóa: ${autoLockLabel}`;

  metricRule.textContent = `${ruleText} | MP: ${mpText}`;

  const cmdText = lastCommandEvent
    ? `${lastCommandEvent.command} (${lastCommandEvent.source}) #${commandCount}`
    : "Chưa có";
  metricCommand.textContent = `${cmdText} | ${(cooldownRemainingMs / 1000).toFixed(1)}s`;
}

let lastHoldProgress = 0;
let lastCooldownMs = 0;
let lastAutoLockMs: number | null = null;
let lastPrimaryHand: ReturnType<GestureEngine["processFrame"]>["primaryHand"] = null;
let lastStaticComparison: ReturnType<GestureEngine["processFrame"]>["staticComparison"] | null = null;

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

    const frameOutput = gestureEngine.processFrame(
      trackingResult.hands,
      canvasElement.width,
      canvasElement.height,
      now,
      trackingResult.procTimeMs,
    );
    lastHoldProgress = frameOutput.holdProgress;
    lastCooldownMs = frameOutput.cooldownRemainingMs;
    lastAutoLockMs = frameOutput.autoLockRemainingMs;
    lastPrimaryHand = frameOutput.primaryHand;
    lastStaticComparison = frameOutput.staticComparison;
    syncEngineStateUI();
  }

  const visibleBadge: GestureCommand | null =
    lastCommandEvent && now - lastCommandUiTimestamp <= COMMAND_BADGE_TTL_MS
      ? lastCommandEvent.command
      : null;

  if (ctx) {
    drawHandOverlay(ctx, canvasElement.width, canvasElement.height, trackingResult, {
      detectionFps: smoothedDetectionFps,
      procTimeMs: smoothedProcMs,
      primaryHand: lastPrimaryHand,
      staticComparison: lastStaticComparison,
      engineState: gestureEngine.getState(),
      holdProgress: lastHoldProgress,
      cooldownRemainingMs: lastCooldownMs,
      lastCommandBadge: visibleBadge,
    });
  }

  const ruleText = lastPrimaryHand && lastStaticComparison
    ? formatStaticGestureLabelVi(lastStaticComparison.ruleBased.gesture)
    : "Không có tay";
  const mpText = lastStaticComparison?.mediaPipe.rawCategory ?? "None";

  updateTelemetryUI(
    trackingResult,
    lastCooldownMs,
    lastAutoLockMs,
    ruleText,
    mpText,
  );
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
  lastHoldProgress = 0;
  lastCooldownMs = 0;
  lastAutoLockMs = null;
  lastPrimaryHand = null;
  lastStaticComparison = null;
  gestureEngine.reset("LOCKED");
  handTracker.resetFrameState();
  syncEngineStateUI();
  updateTelemetryUI(null, 0, null, "--", "--");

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
    const params = gestureEngine.getParams();
    const delegate = await handTracker.init({
      wasmBasePath: "/wasm",
      modelAssetPath: "/models/gesture_recognizer.task",
      numHands: selectedNumHands,
      minConfidence: params.minConfidence,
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

function toggleLockManual(): void {
  const nextState = gestureEngine.getState() === "ARMED" ? "LOCKED" : "ARMED";
  gestureEngine.forceState(nextState, performance.now(), true);
  syncEngineStateUI();
}

startButton.addEventListener("click", () => {
  void handleStartCamera();
});

stopButton.addEventListener("click", () => {
  handleStopCamera();
});

toggleLockButton.addEventListener("click", () => {
  toggleLockManual();
});

window.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) {
    return;
  }
  if (event.key.toLowerCase() === "l") {
    toggleLockManual();
  }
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
  const updated = gestureEngine.updateParams(getPresetParams());
  void handTracker.setConfidenceThreshold(updated.minConfidence);
});

window.addEventListener("beforeunload", () => {
  stopTrackingLoop();
  cameraService.stop();
  handTracker.dispose();
});

syncEngineStateUI();
void refreshDeviceList();
void initializeModel();
