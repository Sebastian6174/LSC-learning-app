import { useCallback, useRef, useState } from "react";
import type { Sample } from "./api";
import type { Frame } from "./landmarks/types";

/** Duración de cada grabación. Alcanza para una seña aislada. */
export const RECORD_MS = 2500;

export type CapturePhase =
  | { kind: "idle" }
  | { kind: "countdown"; seconds: number }
  | { kind: "recording"; durationMs: number };

export type LiveState = "escuchando" | "señando";

export type FrameListener =(frame: Frame, aspect: number) => void;

const sleep =(ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Graba los cuadros que llegan por `push` durante un tiempo fijo, después de una
 * cuenta regresiva. `push` se llama con cada cuadro procesado, grabando o no.
 */
export function useCapture() {
  const [phase, setPhase] = useState<CapturePhase>({ kind: "idle" });
  /** Estado de la segmentación en vivo, para mostrarlo sobre el video (null: apagada). */
  const [live, setLive] = useState<LiveState | null>(null);
  const buffer = useRef<Frame[] | null>(null);
  const aspect = useRef(16 / 9);
  const busy = useRef(false);

  const listeners = useRef(new Set<FrameListener>());

  const push = useCallback((frame: Frame, videoAspect: number) => {
    aspect.current = videoAspect;
    buffer.current?.push(frame);
    listeners.current.forEach((fn) => fn(frame, videoAspect));
  }, []);

  /** Recibir todos los cuadros (para segmentar en vivo). Devuelve cómo dejar de recibirlos. */
  const subscribe = useCallback((fn: FrameListener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const capture = useCallback(async (countdownS: number, durationMs = RECORD_MS): Promise<Sample> => {
    if (busy.current) throw new Error("Ya hay una grabación en curso");
    busy.current = true;
    try {
      for (let s = countdownS; s > 0; s--) {
        setPhase({ kind: "countdown", seconds: s });
        await sleep(1000);
      }
      buffer.current = [];
      setPhase({ kind: "recording", durationMs });
      await sleep(durationMs);
      const frames = buffer.current;
      return { frames, aspect: aspect.current };
    } finally {
      buffer.current = null;
      busy.current = false;
      setPhase({ kind: "idle" });
    }
  }, []);

  return { phase, push, capture, subscribe, live, setLive };
}

export type Capture = ReturnType<typeof useCapture>;
