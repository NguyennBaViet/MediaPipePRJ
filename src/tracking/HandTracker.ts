import {
  FilesetResolver,
  GestureRecognizer,
  type GestureRecognizerResult,
  type NormalizedLandmark,
} from "@mediapipe/tasks-vision";

export interface CannedGesturePrediction {
  categoryName: string;
  score: number;
}

export interface DetectedHandRaw {
  /** 21 điểm mốc chuẩn hóa [0..1] theo khung hình gốc (chưa lật gương) */
  landmarks: NormalizedLandmark[];
  /** Tay trái / phải theo góc nhìn MediaPipe */
  handedness: string | null;
  handednessScore: number | null;
  /** Nhãn cử chỉ tĩnh có sẵn từ mô hình MediaPipe (Open_Palm, Closed_Fist, ...) */
  cannedGesture: CannedGesturePrediction | null;
}

export interface HandTrackingResult {
  timestampMs: number;
  procTimeMs: number;
  isNewFrame: boolean;
  delegate: "GPU" | "CPU";
  hands: DetectedHandRaw[];
}

export interface HandTrackerOptions {
  wasmBasePath?: string;
  modelAssetPath?: string;
  numHands?: number;
  minConfidence?: number;
}

/**
 * Lớp bọc MediaPipe GestureRecognizer chạy ở chế độ VIDEO trên trình duyệt.
 * Chỉ thực hiện nhận diện cục bộ, không lưu hoặc gửi khung hình ra ngoài.
 */
export class HandTracker {
  private recognizer: GestureRecognizer | null = null;
  private delegate: "GPU" | "CPU" = "GPU";
  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private lastResult: HandTrackingResult | null = null;

  public isReady(): boolean {
    return this.recognizer !== null;
  }

  public getDelegate(): "GPU" | "CPU" {
    return this.delegate;
  }

  /**
   * Khởi tạo WASM runtime và nạp tệp gesture_recognizer.task từ thư mục public/.
   * Tự động fallback sang CPU nếu trình duyệt/GPU không hỗ trợ WebGL delegate.
   */
  public async init(options: HandTrackerOptions = {}): Promise<"GPU" | "CPU"> {
    this.dispose();

    const {
      wasmBasePath = "/wasm",
      modelAssetPath = "/models/gesture_recognizer.task",
      numHands = 2,
      minConfidence = 0.5,
    } = options;

    const vision = await FilesetResolver.forVisionTasks(wasmBasePath);

    try {
      this.recognizer = await this.createRecognizer(
        vision,
        modelAssetPath,
        numHands,
        minConfidence,
        "GPU",
      );
      this.delegate = "GPU";
    } catch (gpuError) {
      console.warn("Không khởi tạo được delegate GPU, chuyển sang CPU:", gpuError);
      this.recognizer = await this.createRecognizer(
        vision,
        modelAssetPath,
        numHands,
        minConfidence,
        "CPU",
      );
      this.delegate = "CPU";
    }

    return this.delegate;
  }

  /**
   * Cập nhật ngưỡng tin cậy của MediaPipe khi người dùng thay đổi tham số.
   */
  public async setConfidenceThreshold(threshold: number): Promise<void> {
    if (!this.recognizer) {
      return;
    }
    await this.recognizer.setOptions({
      minHandDetectionConfidence: threshold,
      minHandPresenceConfidence: threshold,
      minTrackingConfidence: threshold,
      cannedGesturesClassifierOptions: {
        scoreThreshold: threshold,
      },
    });
  }

  /**
   * Cập nhật số lượng bàn tay tối đa MediaPipe theo dõi (1 tay giúp giảm độ trễ khi chỉ có một người).
   */
  public async setNumHands(numHands: number): Promise<void> {
    if (!this.recognizer) {
      return;
    }
    await this.recognizer.setOptions({
      numHands,
    });
  }

  /**
   * Chạy nhận diện trên khung hình video hiện tại.
   * Trả về null nếu video chưa sẵn sàng có khung hình.
   */
  public detectForVideo(
    videoElement: HTMLVideoElement,
    nowMs: number = performance.now(),
  ): HandTrackingResult | null {
    if (!this.recognizer) {
      throw new Error("HandTracker chưa được khởi tạo. Hãy gọi init() trước.");
    }

    if (
      videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      videoElement.videoWidth === 0 ||
      videoElement.videoHeight === 0
    ) {
      return null;
    }

    // Tránh chạy suy luận lặp lại trên cùng một khung hình camera khi tần số màn hình cao hơn FPS camera
    if (videoElement.currentTime === this.lastVideoTime && this.lastResult) {
      return {
        ...this.lastResult,
        timestampMs: nowMs,
        isNewFrame: false,
      };
    }
    this.lastVideoTime = videoElement.currentTime;

    // Chế độ VIDEO của MediaPipe yêu cầu timestamp tăng nghiêm ngặt giữa các lần gọi
    const safeTimestampMs =
      nowMs > this.lastTimestampMs ? nowMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = safeTimestampMs;

    const startTime = performance.now();
    const rawResult = this.recognizer.recognizeForVideo(videoElement, safeTimestampMs);
    const procTimeMs = performance.now() - startTime;

    const parsedResult: HandTrackingResult = {
      timestampMs: safeTimestampMs,
      procTimeMs,
      isNewFrame: true,
      delegate: this.delegate,
      hands: HandTracker.mapRecognizerResult(rawResult),
    };

    this.lastResult = parsedResult;
    return parsedResult;
  }

  /**
   * Đặt lại bộ đệm khung hình khi tắt/mở lại webcam.
   */
  public resetFrameState(): void {
    this.lastVideoTime = -1;
    this.lastResult = null;
  }

  /**
   * Giải phóng bộ nhớ WASM/WebGL của GestureRecognizer.
   */
  public dispose(): void {
    if (this.recognizer) {
      this.recognizer.close();
      this.recognizer = null;
    }
    this.lastVideoTime = -1;
    this.lastTimestampMs = 0;
    this.lastResult = null;
  }

  private async createRecognizer(
    vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    modelAssetPath: string,
    numHands: number,
    minConfidence: number,
    delegate: "GPU" | "CPU",
  ): Promise<GestureRecognizer> {
    return GestureRecognizer.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath,
        delegate,
      },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: minConfidence,
      minHandPresenceConfidence: minConfidence,
      minTrackingConfidence: minConfidence,
      cannedGesturesClassifierOptions: {
        scoreThreshold: minConfidence,
      },
    });
  }

  private static mapRecognizerResult(raw: GestureRecognizerResult): DetectedHandRaw[] {
    const hands: DetectedHandRaw[] = [];
    const totalHands = raw.landmarks.length;

    for (let i = 0; i < totalHands; i++) {
      const landmarks = raw.landmarks[i];
      if (!landmarks || landmarks.length === 0) {
        continue;
      }

      const topHandedness = raw.handedness[i]?.[0];
      const topGesture = raw.gestures[i]?.[0];

      hands.push({
        landmarks,
        handedness: topHandedness?.categoryName ?? null,
        handednessScore: topHandedness?.score ?? null,
        cannedGesture: topGesture
          ? {
              categoryName: topGesture.categoryName,
              score: topGesture.score,
            }
          : null,
      });
    }

    return hands;
  }
}
