export interface CameraOptions {
  /** Chiều rộng mong muốn (pixel) */
  width?: number;
  /** Chiều cao mong muốn (pixel) */
  height?: number;
  /** Tốc độ khung hình mong muốn (FPS) */
  frameRate?: number;
  /** ID thiết bị camera cụ thể (nếu người dùng chọn thủ công) */
  deviceId?: string;
}

export interface CameraStreamInfo {
  width: number;
  height: number;
  frameRate: number | null;
  deviceLabel: string;
}

/**
 * Dịch vụ quản lý webcam phía trình duyệt (client-side hoàn toàn).
 * Không lưu ảnh/video và không gửi dữ liệu ra ngoài máy người dùng.
 */
export class CameraService {
  private stream: MediaStream | null = null;
  private videoElement: HTMLVideoElement | null = null;

  /**
   * Kiểm tra trình duyệt có hỗ trợ getUserMedia trong ngữ cảnh bảo mật (localhost/HTTPS) hay không.
   */
  public static isSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices !== "undefined" &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  /**
   * Lấy danh sách các thiết bị camera đang kết nối.
   * Lưu ý: Nhãn thiết bị (label) chỉ đầy đủ sau khi người dùng đã cấp quyền camera ít nhất một lần.
   */
  public async listVideoDevices(): Promise<MediaDeviceInfo[]> {
    if (
      typeof navigator === "undefined" ||
      typeof navigator.mediaDevices === "undefined" ||
      typeof navigator.mediaDevices.enumerateDevices !== "function"
    ) {
      return [];
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === "videoinput");
  }

  /**
   * Khởi động webcam và gắn luồng video vào thẻ <video>.
   */
  public async start(
    videoElement: HTMLVideoElement,
    options: CameraOptions = {},
  ): Promise<CameraStreamInfo> {
    if (!CameraService.isSupported()) {
      throw new Error(
        "Trình duyệt không hỗ trợ truy cập webcam hoặc trang không chạy trên localhost/HTTPS.",
      );
    }

    // Dừng luồng cũ (nếu có) trước khi mở luồng mới để tránh rò rỉ tài nguyên camera
    this.stop();

    const {
      width = 1280,
      height = 720,
      frameRate = 30,
      deviceId,
    } = options;

    const videoConstraints: MediaTrackConstraints = {
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: frameRate },
    };

    if (deviceId) {
      videoConstraints.deviceId = { exact: deviceId };
    } else {
      videoConstraints.facingMode = "user";
    }

    let mediaStream: MediaStream;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      });
    } catch (error) {
      throw new Error(CameraService.formatMediaError(error));
    }

    this.stream = mediaStream;
    this.videoElement = videoElement;

    // Thuộc tính cần thiết để Chrome phát video webcam tự động không cần âm thanh
    videoElement.autoplay = true;
    videoElement.muted = true;
    videoElement.playsInline = true;
    videoElement.srcObject = mediaStream;

    try {
      await CameraService.waitForVideoReady(videoElement);
      await videoElement.play();
    } catch (error) {
      this.stop();
      const message =
        error instanceof Error ? error.message : "Không thể phát luồng video từ webcam.";
      throw new Error(message);
    }

    const activeTrack = mediaStream.getVideoTracks()[0];
    const settings = activeTrack?.getSettings();

    return {
      width: videoElement.videoWidth,
      height: videoElement.videoHeight,
      frameRate: settings?.frameRate ?? null,
      deviceLabel: activeTrack?.label || "Webcam mặc định",
    };
  }

  /**
   * Dừng webcam và giải phóng thiết bị camera.
   */
  public stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }

    if (this.videoElement) {
      this.videoElement.pause();
      this.videoElement.srcObject = null;
      this.videoElement = null;
    }
  }

  /**
   * Kiểm tra webcam hiện có đang chạy hay không.
   */
  public isRunning(): boolean {
    if (!this.stream || !this.videoElement) {
      return false;
    }
    const tracks = this.stream.getVideoTracks();
    return tracks.some((track) => track.readyState === "live");
  }

  /**
   * Lấy kích thước khung hình thực tế của thẻ video.
   */
  public getVideoSize(): { width: number; height: number } {
    if (!this.videoElement) {
      return { width: 0, height: 0 };
    }
    return {
      width: this.videoElement.videoWidth,
      height: this.videoElement.videoHeight,
    };
  }

  private static waitForVideoReady(videoElement: HTMLVideoElement): Promise<void> {
    if (videoElement.readyState >= HTMLMediaElement.HAVE_METADATA && videoElement.videoWidth > 0) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const timeoutMs = 8000;
      const timerId = window.setTimeout(() => {
        cleanup();
        reject(new Error("Quá thời gian chờ webcam trả về dữ liệu khung hình."));
      }, timeoutMs);

      const handleLoadedMetadata = (): void => {
        if (videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
          cleanup();
          resolve();
        }
      };

      const handleError = (): void => {
        cleanup();
        reject(new Error("Thẻ video gặp lỗi khi tải luồng webcam."));
      };

      const cleanup = (): void => {
        window.clearTimeout(timerId);
        videoElement.removeEventListener("loadedmetadata", handleLoadedMetadata);
        videoElement.removeEventListener("error", handleError);
      };

      videoElement.addEventListener("loadedmetadata", handleLoadedMetadata);
      videoElement.addEventListener("error", handleError);
    });
  }

  private static formatMediaError(error: unknown): string {
    if (error instanceof DOMException) {
      switch (error.name) {
        case "NotAllowedError":
        case "PermissionDeniedError":
          return "Bạn đã từ chối quyền truy cập webcam. Hãy cấp quyền camera cho localhost trên Chrome rồi thử lại.";
        case "NotFoundError":
        case "DevicesNotFoundError":
          return "Không tìm thấy webcam nào đang kết nối với máy tính.";
        case "NotReadableError":
        case "TrackStartError":
          return "Webcam đang bị ứng dụng khác chiếm dụng (ví dụ Zoom, Meet, OBS) hoặc gặp lỗi phần cứng.";
        case "OverconstrainedError":
          return "Webcam không hỗ trợ cấu hình độ phân giải hoặc thiết bị đã chọn.";
        case "SecurityError":
          return "Không thể truy cập webcam do trang không chạy trong ngữ cảnh bảo mật (hãy dùng http://localhost).";
        default:
          return `Lỗi truy cập webcam (${error.name}): ${error.message}`;
      }
    }
    if (error instanceof Error) {
      return error.message;
    }
    return "Đã xảy ra lỗi không xác định khi mở webcam.";
  }
}
