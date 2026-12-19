// Copia el runtime WASM de MediaPipe y descarga los modelos a public/,
// para que la app funcione sin depender de CDNs (útil en el salón del hackathon).
import { cp, mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(root, "public");

const MODELS = {
  "hand_landmarker.task":
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  "pose_landmarker_lite.task":
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
};

const exists = (p) => stat(p).then(() => true, () => false);

await mkdir(join(pub, "mediapipe"), { recursive: true });
await cp(
  join(root, "node_modules/@mediapipe/tasks-vision/wasm"),
  join(pub, "mediapipe/wasm"),
  { recursive: true },
);

await mkdir(join(pub, "models"), { recursive: true });
for (const [name, url] of Object.entries(MODELS)) {
  const dest = join(pub, "models", name);
  if (await exists(dest)) continue;
  console.log(`Descargando ${name}...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo descargar ${url}: ${res.status}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
}
console.log("Recursos de MediaPipe listos en public/");
