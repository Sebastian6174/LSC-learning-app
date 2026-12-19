import type { Frame, Point } from "./landmarks/types";

/**
 * Segmentación por pausas: corta un flujo continuo de cuadros en señas sueltas.
 *
 * Cada cuadro se clasifica con dos señales, medidas en anchos de hombros para que
 * no dependan de la distancia a la cámara:
 *
 * - **Activa**: alguna mano se ve y su muñeca está por encima de la línea de
 *   reposo (las manos abajo, en el regazo o fuera de cuadro, son reposo).
 * - **Velocidad**: cuánto se movieron en promedio los 21 puntos de la mano desde
 *   el cuadro anterior (anchos de hombros por segundo), suavizada para quitar el
 *   temblor de MediaPipe.
 *
 * Una seña empieza cuando una mano activa se mueve más rápido que `moveSpeed`, y
 * termina con una de dos pausas:
 *
 * - **reposo**: las manos bajan o salen de cuadro durante `restMs`;
 * - **quieta**: las manos siguen arriba pero quietas durante `holdMs`.
 *
 * Después de una pausa hace falta moverse de nuevo para empezar otra seña, así
 * que dejar las manos quietas en el aire no produce señas repetidas.
 */

export interface SegmenterOptions {
  /** Línea de reposo: muñeca más abajo que esto (anchos de hombros bajo los hombros). */
  restDrop: number;
  /** Velocidad para empezar una seña (anchos de hombros / s). */
  moveSpeed: number;
  /** Por debajo de esta velocidad la mano cuenta como quieta. */
  stillSpeed: number;
  /** Manos arriba y quietas este tiempo: termina la seña. */
  holdMs: number;
  /** Manos abajo o fuera de cuadro este tiempo: termina la seña. */
  restMs: number;
  /** Cuadros de antes del arranque que se agregan al segmento. */
  preRollMs: number;
  /** Cuadros de quietud que se dejan al final, para no cortar la seña en seco. */
  postRollMs: number;
  /** Segmentos más cortos se descartan (un gesto accidental). */
  minMs: number;
  /** Segmentos más largos se descartan: casi seguro son varias señas sin pausa. */
  maxMs: number;
  /** Cuadros con mano necesarios (el backend exige 6). */
  minHandFrames: number;
  /** Suavizado de la velocidad: peso del cuadro nuevo (0..1). */
  smoothing: number;
}

export const DEFAULT_OPTIONS: SegmenterOptions = {
  restDrop: 1.6,
  moveSpeed: 1.0,
  stillSpeed: 0.45,
  holdMs: 450,
  restMs: 200,
  preRollMs: 250,
  postRollMs: 100,
  minMs: 300,
  maxMs: 4000,
  minHandFrames: 6,
  smoothing: 0.35,
};

export type EndReason = "reposo" | "quieta";

export type SegmenterEvent =
  | { kind: "start"; t: number }
  | { kind: "segment"; frames: Frame[]; aspect: number; reason: EndReason; durationMs: number }
  | { kind: "discarded"; reason: "corta" | "larga"; durationMs: number };

export interface SegmenterStatus {
  signing: boolean;
  active: boolean;
  /** Velocidad suavizada, en anchos de hombros por segundo. */
  speed: number;
}

const L_SHOULDER = 11;
const R_SHOULDER = 12;
const WRIST = 0;
/** Ancho de hombros supuesto (unidades cuadradas) mientras no se ve el cuerpo. */
const FALLBACK_WIDTH = 0.25;

interface Body {
  /** y de los hombros (normalizado por el alto). */
  y: number;
  /** ancho de hombros en unidades cuadradas. */
  width: number;
}

export class Segmenter {
  readonly options: SegmenterOptions;

  private body: Body | null = null;
  private prevHands: { left: Point[] | null; right: Point[] | null; t: number } | null = null;
  private speed = 0;
  private active = false;

  private signing = false;
  private pre: Frame[] = [];
  private frames: Frame[] = [];
  private aspect = 16 / 9;
  private startT = 0;
  private lastActiveT = 0;
  private lastMoveT = 0;

  constructor(options: Partial<SegmenterOptions> = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  status(): SegmenterStatus {
    return { signing: this.signing, active: this.active, speed: this.speed };
  }

  reset(): void {
    this.prevHands = null;
    this.speed = 0;
    this.active = false;
    this.signing = false;
    this.pre = [];
    this.frames = [];
  }

  /** Procesa un cuadro. Devuelve un evento cuando empieza o termina una seña. */
  push(frame: Frame, aspect: number): SegmenterEvent | null {
    const o = this.options;
    const t = frame.t;
    this.aspect = aspect;
    this.updateBody(frame, aspect);
    this.active = this.isActive(frame);
    this.updateSpeed(frame, aspect);
    const moving = this.active && this.speed > o.stillSpeed;

    if (!this.signing) {
      this.pre.push(frame);
      while (this.pre.length && t - this.pre[0].t > o.preRollMs) this.pre.shift();
      if (this.active && this.speed > o.moveSpeed) {
        this.signing = true;
        this.frames = this.pre;
        this.pre = [];
        this.startT = t;
        this.lastActiveT = t;
        this.lastMoveT = t;
        return { kind: "start", t };
      }
      return null;
    }

    this.frames.push(frame);
    if (this.active) this.lastActiveT = t;
    if (moving) this.lastMoveT = t;

    if (t - this.startT > o.maxMs) {
      return this.finish({ kind: "discarded", reason: "larga", durationMs: t - this.startT });
    }
    if (!this.active && t - this.lastActiveT >= o.restMs) {
      return this.cut(this.lastActiveT, "reposo");
    }
    if (this.active && t - this.lastMoveT >= o.holdMs) {
      return this.cut(this.lastMoveT + o.postRollMs, "quieta");
    }
    return null;
  }

  private cut(until: number, reason: EndReason): SegmenterEvent {
    const o = this.options;
    const frames = this.frames.filter((f) => f.t <= until);
    const withHands = frames.filter((f) => f.leftHand || f.rightHand);
    const durationMs = withHands.length ? withHands[withHands.length - 1].t - withHands[0].t : 0;
    if (durationMs < o.minMs || withHands.length < o.minHandFrames) {
      return this.finish({ kind: "discarded", reason: "corta", durationMs });
    }
    return this.finish({ kind: "segment", frames, aspect: this.aspect, reason, durationMs });
  }

  private finish(event: SegmenterEvent): SegmenterEvent {
    this.signing = false;
    this.frames = [];
    this.pre = [];
    return event;
  }

  private updateBody(frame: Frame, aspect: number): void {
    const pose = frame.pose;
    if (!pose || pose.length <= R_SHOULDER) return;
    const l = pose[L_SHOULDER];
    const r = pose[R_SHOULDER];
    const width = Math.hypot((l.x - r.x) * aspect, l.y - r.y);
    if (width < 1e-3) return;
    const y = (l.y + r.y) / 2;
    // El cuerpo casi no se mueve: se suaviza para que el temblor no cambie la escala.
    this.body = this.body
      ? { y: this.body.y * 0.8 + y * 0.2, width: this.body.width * 0.8 + width * 0.2 }
      : { y, width };
  }

  private width(): number {
    return this.body?.width ?? FALLBACK_WIDTH;
  }

  private isActive(frame: Frame): boolean {
    const hands = [frame.leftHand, frame.rightHand].filter((h): h is Point[] => !!h);
    if (!hands.length) return false;
    if (!this.body) return true; // sin cuerpo no hay línea de reposo: basta con ver la mano
    const restY = this.body.y + this.options.restDrop * this.body.width;
    return hands.some((h) => h[WRIST].y < restY);
  }

  private updateSpeed(frame: Frame, aspect: number): void {
    const prev = this.prevHands;
    this.prevHands = { left: frame.leftHand, right: frame.rightHand, t: frame.t };
    if (!prev) return;
    const dt = (frame.t - prev.t) / 1000;
    if (dt <= 0) return;

    let instant = 0;
    for (const [now, before] of [
      [frame.leftHand, prev.left],
      [frame.rightHand, prev.right],
    ] as const) {
      if (!now || !before) continue;
      const n = Math.min(now.length, before.length);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        sum += Math.hypot((now[i].x - before[i].x) * aspect, now[i].y - before[i].y);
      }
      instant = Math.max(instant, sum / n / this.width() / dt);
    }
    this.speed = this.speed * (1 - this.options.smoothing) + instant * this.options.smoothing;
  }
}
