import { useEffect, useRef, useState, type ReactNode } from "react";
import { drawFrame } from "../landmarks/draw";
import type { Tracker } from "../landmarks/tracker";
import type { Frame } from "../landmarks/types";

export interface FrameInfo {
  fps: number;
  /** ancho / alto del video */
  aspect: number;
}

interface Props {
  tracker: Tracker | null;
  /** Se llama una vez por cada cuadro procesado. */
  onFrame: (frame: Frame, info: FrameInfo) => void;
  /** Se dibuja encima del video, sin espejar (cuenta regresiva, etc.). */
  children?: ReactNode;
}

export function CameraView({ tracker, onFrame, children }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onFrameRef = useRef(onFrame);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  // Encender la cámara.
  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;

    navigator.mediaDevices
      .getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: false,
      })
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = s;
        await video.play();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        setCameraError(
          name === "NotAllowedError"
            ? "Permiso de cámara denegado. Habilítalo en el navegador y recarga."
            : name === "NotFoundError"
              ? "No se encontró ninguna cámara."
              : `No se pudo abrir la cámara: ${String(err)}`,
        );
      });

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Bucle de detección: un cuadro nuevo de video → puntos clave → dibujo.
  useEffect(() => {
    if (!tracker) return;
    let raf = 0;
    let lastVideoTime = -1;
    let lastTs = 0;
    let fps = 0;

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      if (video.currentTime === lastVideoTime) return; // aún no hay cuadro nuevo
      lastVideoTime = video.currentTime;

      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }

      const now = performance.now();
      const frame = tracker.detect(video, now);

      if (lastTs) {
        const instant = 1000 / (now - lastTs);
        fps = fps ? fps * 0.9 + instant * 0.1 : instant;
      }
      lastTs = now;

      const ctx = canvas.getContext("2d");
      if (ctx) drawFrame(ctx, frame, canvas.width, canvas.height);
      onFrameRef.current(frame, { fps, aspect: video.videoWidth / video.videoHeight });
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [tracker]);

  return (
    <div className="camera">
      {/* El video y el canvas se espejan solo al mostrarlos: los datos no se espejan. */}
      <video ref={videoRef} className="camera__layer" playsInline muted />
      <canvas ref={canvasRef} className="camera__layer" />
      {cameraError && <div className="camera__message camera__message--error">{cameraError}</div>}
      {!cameraError && !tracker && <div className="camera__message">Cargando modelos de MediaPipe…</div>}
      {children}
    </div>
  );
}
