import {
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
  type NormalizedLandmark,
  type WasmFileset,
} from "@mediapipe/tasks-vision";
import type { Frame, Point } from "./types";

// Servidos desde public/ (los prepara scripts/fetch-assets.mjs).
const BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${BASE}mediapipe/wasm`;
const HAND_MODEL = `${BASE}models/hand_landmarker.task`;
const POSE_MODEL = `${BASE}models/pose_landmarker_lite.task`;

export type Delegate = "GPU" | "CPU";

export interface Tracker {
  delegate: Delegate;
  /** Extrae los puntos clave de un cuadro. timestampMs debe crecer siempre. */
  detect(video: HTMLVideoElement, timestampMs: number): Frame;
  close(): void;
}

async function createModels(fileset: WasmFileset, delegate: Delegate) {
  const hands = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: HAND_MODEL, delegate },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    const pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      outputSegmentationMasks: false,
    });
    return { hands, pose };
  } catch (err) {
    hands.close();
    throw err;
  }
}

const toPoint = (p: NormalizedLandmark): Point => ({ x: p.x, y: p.y, z: p.z });
const toPosePoint = (p: NormalizedLandmark): Point => ({
  x: p.x,
  y: p.y,
  z: p.z,
  visibility: p.visibility,
});

export async function createTracker(): Promise<Tracker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);

  let delegate: Delegate = "GPU";
  let models: Awaited<ReturnType<typeof createModels>>;
  try {
    models = await createModels(fileset, "GPU");
  } catch (err) {
    console.warn("GPU no disponible, usando CPU", err);
    delegate = "CPU";
    models = await createModels(fileset, "CPU");
  }
  const { hands, pose } = models;

  return {
    delegate,
    detect(video, timestampMs) {
      const handResult = hands.detectForVideo(video, timestampMs);
      const poseResult = pose.detectForVideo(video, timestampMs);

      const frame: Frame = {
        t: timestampMs,
        leftHand: null,
        rightHand: null,
        pose: poseResult.landmarks[0]?.map(toPosePoint) ?? null,
      };
      poseResult.close();

      // En esta versión de MediaPipe, "Left"/"Right" es la mano real de la
      // persona siempre que la imagen NO esté espejada (la del <video> no lo
      // está: solo la espejamos por CSS al mostrarla).
      handResult.landmarks.forEach((landmarks, i) => {
        const points = landmarks.map(toPoint);
        const side = handResult.handedness[i]?.[0]?.categoryName;
        // Si el modelo marca las dos manos con el mismo lado, la segunda va al hueco libre.
        const goesLeft = side === "Left" ? !frame.leftHand : !!frame.rightHand;
        if (goesLeft) frame.leftHand = points;
        else frame.rightHand = points;
      });

      return frame;
    },
    close() {
      hands.close();
      pose.close();
    },
  };
}
