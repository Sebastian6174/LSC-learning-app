import type { Frame, Point } from "./types";

// Pares de índices que forman los huesos de la mano (21 puntos, 0 = muñeca).
const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], // pulgar
  [0, 5], [5, 6], [6, 7], [7, 8], // índice
  [9, 10], [10, 11], [11, 12], // medio
  [13, 14], [14, 15], [15, 16], // anular
  [0, 17], [17, 18], [18, 19], [19, 20], // meñique
  [5, 9], [9, 13], [13, 17], // palma
];

// Solo la parte superior del cuerpo: es la que importa para señar.
const POSE_CONNECTIONS: [number, number][] = [
  [11, 12], // hombros
  [11, 13], [13, 15], // brazo izquierdo
  [12, 14], [14, 16], // brazo derecho
  [11, 23], [12, 24], [23, 24], // torso
];
const POSE_POINTS_TO_DRAW = [0, 11, 12, 13, 14, 15, 16, 23, 24];
const MIN_VISIBILITY = 0.5;

export const COLORS = {
  left: "#f59e0b",
  right: "#22d3ee",
  pose: "rgba(255, 255, 255, 0.75)",
};

function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  connections: [number, number][],
  indices: number[],
  color: string,
  w: number,
  h: number,
  radius: number,
) {
  const visible = (p: Point | undefined) =>
    !!p && (p.visibility === undefined || p.visibility >= MIN_VISIBILITY);

  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, radius * 0.6);
  ctx.beginPath();
  for (const [a, b] of connections) {
    const pa = points[a];
    const pb = points[b];
    if (!visible(pa) || !visible(pb)) continue;
    ctx.moveTo(pa.x * w, pa.y * h);
    ctx.lineTo(pb.x * w, pb.y * h);
  }
  ctx.stroke();

  ctx.fillStyle = color;
  for (const i of indices) {
    const p = points[i];
    if (!visible(p)) continue;
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

const ALL_HAND_POINTS = Array.from({ length: 21 }, (_, i) => i);

export function drawFrame(ctx: CanvasRenderingContext2D, frame: Frame, w: number, h: number) {
  ctx.clearRect(0, 0, w, h);
  const r = Math.max(3, w / 250);
  if (frame.pose) drawSkeleton(ctx, frame.pose, POSE_CONNECTIONS, POSE_POINTS_TO_DRAW, COLORS.pose, w, h, r);
  if (frame.leftHand) drawSkeleton(ctx, frame.leftHand, HAND_CONNECTIONS, ALL_HAND_POINTS, COLORS.left, w, h, r);
  if (frame.rightHand) drawSkeleton(ctx, frame.rightHand, HAND_CONNECTIONS, ALL_HAND_POINTS, COLORS.right, w, h, r);
}
