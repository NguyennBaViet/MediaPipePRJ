import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const wasmSourceDir = path.join(projectRoot, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const wasmTargetDir = path.join(projectRoot, "public", "wasm");
const modelTargetDir = path.join(projectRoot, "public", "models");
const modelTargetPath = path.join(modelTargetDir, "gesture_recognizer.task");

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

async function copyWasmAssets(): Promise<void> {
  await mkdir(wasmTargetDir, { recursive: true });
  const entries = await readdir(wasmSourceDir, { withFileTypes: true });
  const wasmFiles = entries.filter((entry) => entry.isFile());

  if (wasmFiles.length === 0) {
    throw new Error(`Không tìm thấy tệp WASM nào trong ${wasmSourceDir}`);
  }

  for (const file of wasmFiles) {
    const src = path.join(wasmSourceDir, file.name);
    const dest = path.join(wasmTargetDir, file.name);
    await copyFile(src, dest);
  }

  console.log(`Đã chép ${wasmFiles.length} tệp WASM vào ${wasmTargetDir}`);
}

async function downloadModel(force: boolean): Promise<void> {
  await mkdir(modelTargetDir, { recursive: true });

  if (!force && (await fileExists(modelTargetPath))) {
    const info = await stat(modelTargetPath);
    console.log(
      `Đã có sẵn ${modelTargetPath} (${(info.size / (1024 * 1024)).toFixed(2)} MB). Dùng --force để tải lại.`,
    );
    return;
  }

  console.log(`Đang tải mô hình từ ${MODEL_URL}...`);
  const response = await fetch(MODEL_URL);
  if (!response.ok) {
    throw new Error(`Tải mô hình thất bại: HTTP ${response.status} ${response.statusText}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.byteLength === 0) {
    throw new Error("Tệp mô hình tải về bị rỗng.");
  }

  await writeFile(modelTargetPath, buffer);
  console.log(
    `Đã lưu ${modelTargetPath} (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB)`,
  );
}

async function main(): Promise<void> {
  const force = process.argv.includes("--force");
  await copyWasmAssets();
  await downloadModel(force);
}

main().catch((error) => {
  console.error("Lỗi khi chuẩn bị tài nguyên MediaPipe:", error);
  process.exitCode = 1;
});
