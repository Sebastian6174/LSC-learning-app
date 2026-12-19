// Ejecutar desde frontend/:  npm test   (Node 22.18+ ejecuta TypeScript directamente)
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Frame, Point } from "../src/landmarks/types.ts";
import { Segmenter, type SegmenterEvent } from "../src/segmenter.ts";

const ASPECT = 16 / 9;
const DT = 33; // ms por cuadro (~30 c/s)
const SHOULDER_Y = 0.55;
const HALF = 0.07; // medio ancho de hombros, normalizado por el ancho

/** Un cuadro: cuerpo fijo y, si se pide, la mano derecha con la muñeca en (x, y). */
function frame(t: number, wrist: [number, number] | null, jitter = 0, seed = 0): Frame {
  const pose: Point[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.35, z: 0 }));
  pose[11] = { x: 0.5 + HALF, y: SHOULDER_Y, z: 0 };
  pose[12] = { x: 0.5 - HALF, y: SHOULDER_Y, z: 0 };
  let hand: Point[] | null = null;
  if (wrist) {
    hand = Array.from({ length: 21 }, (_, i) => {
      const noise = jitter ? Math.sin(seed * 12.9898 + i * 78.233) * jitter : 0;
      return { x: wrist[0] + (i % 5) * 0.01 + noise, y: wrist[1] - Math.floor(i / 5) * 0.015 + noise, z: 0 };
    });
  }
  return { t, leftHand: null, rightHand: hand, pose };
}

/** Escena: lista de tramos que se encadenan en el tiempo. */
type Piece =
  | { rest: number } // ms sin manos
  | { hold: number; at?: [number, number]; jitter?: number } // ms con la mano arriba y quieta
  | { move: number; from?: [number, number]; to?: [number, number] }; // ms moviéndose

const UP: [number, number] = [0.45, 0.5];
const UP2: [number, number] = [0.6, 0.4];

function scene(pieces: Piece[]): Frame[] {
  const frames: Frame[] = [];
  let t = 0;
  let i = 0;
  for (const p of pieces) {
    const ms = "rest" in p ? p.rest : "hold" in p ? p.hold : p.move;
    const n = Math.round(ms / DT);
    for (let k = 0; k < n; k++, t += DT, i++) {
      if ("rest" in p) frames.push(frame(t, null));
      else if ("hold" in p) frames.push(frame(t, p.at ?? UP, p.jitter ?? 0, i));
      else {
        const a = p.from ?? UP;
        const b = p.to ?? UP2;
        const s = n > 1 ? k / (n - 1) : 1;
        frames.push(frame(t, [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]));
      }
    }
  }
  return frames;
}

function run(frames: Frame[], seg = new Segmenter()): SegmenterEvent[] {
  return frames.map((f) => seg.push(f, ASPECT)).filter((e): e is SegmenterEvent => e !== null);
}

const ends = (events: SegmenterEvent[]) => events.filter((e) => e.kind !== "start");

test("una seña entre dos reposos", () => {
  const events = run(scene([{ rest: 500 }, { move: 700 }, { rest: 500 }]));
  assert.deepEqual(events.map((e) => e.kind), ["start", "segment"]);
  const seg = events[1];
  assert.ok(seg.kind === "segment" && seg.reason === "reposo");
  assert.ok(seg.durationMs > 550 && seg.durationMs < 800, `duración ${seg.durationMs}`);
  assert.ok(seg.frames.every((f) => f.t < 1300));
});

test("dos señas separadas por una pausa con las manos arriba", () => {
  const events = ends(
    run(scene([{ rest: 300 }, { move: 600 }, { hold: 700, at: UP2 }, { move: 600, from: UP2, to: UP }, { rest: 400 }])),
  );
  assert.deepEqual(
    events.map((e) => (e.kind === "segment" ? e.reason : e.kind)),
    ["quieta", "reposo"],
  );
});

test("quedarse quieto después de una seña no repite la seña", () => {
  const events = ends(run(scene([{ rest: 300 }, { move: 600 }, { hold: 3000, at: UP2 }])));
  assert.equal(events.length, 1);
});

test("el temblor de las manos quietas no cuenta como seña", () => {
  const events = run(scene([{ rest: 300 }, { hold: 3000, jitter: 0.003 }, { rest: 300 }]));
  assert.deepEqual(events, []);
});

test("un gesto muy corto se descarta", () => {
  const events = ends(run(scene([{ rest: 300 }, { move: 130 }, { rest: 400 }])));
  assert.equal(events.length, 1);
  assert.ok(events[0].kind === "discarded" && events[0].reason === "corta");
});

test("mover las manos abajo, en reposo, no es una seña", () => {
  const low: [number, number] = [0.45, 0.98];
  const events = run(scene([{ rest: 300 }, { move: 800, from: low, to: [0.6, 0.97] }, { rest: 300 }]));
  assert.deepEqual(events, []);
});

test("un movimiento sin pausas demasiado largo se descarta", () => {
  const pieces: Piece[] = [{ rest: 300 }];
  for (let k = 0; k < 8; k++) pieces.push({ move: 600, from: k % 2 ? UP2 : UP, to: k % 2 ? UP : UP2 });
  const events = ends(run(scene(pieces), new Segmenter({ maxMs: 3000 })));
  assert.ok(events[0].kind === "discarded" && events[0].reason === "larga");
});

test("el segmento incluye un poco de antes del arranque", () => {
  const frames = scene([{ rest: 500 }, { hold: 400 }, { move: 600 }, { rest: 400 }]);
  const events = run(frames);
  const start = events.find((e) => e.kind === "start")!;
  const seg = events.find((e) => e.kind === "segment")!;
  assert.ok(seg.kind === "segment" && start.kind === "start");
  assert.ok(seg.frames[0].t < start.t);
});

test("da igual la distancia a la cámara", () => {
  // Más lejos: todo se ve a la mitad del tamaño, incluido el recorrido de la mano.
  const far = scene([{ rest: 300 }, { move: 700 }, { rest: 300 }]).map((f) => ({
    ...f,
    pose: f.pose!.map((p) => ({ ...p, x: 0.5 + (p.x - 0.5) / 2, y: 0.5 + (p.y - 0.5) / 2 })),
    rightHand: f.rightHand && f.rightHand.map((p) => ({ ...p, x: 0.5 + (p.x - 0.5) / 2, y: 0.5 + (p.y - 0.5) / 2 })),
  }));
  assert.deepEqual(ends(run(far)).map((e) => e.kind), ["segment"]);
});
