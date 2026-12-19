import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useCapture } from "./capture";
import { CameraView, type FrameInfo } from "./components/CameraView";
import { CaptureOverlay } from "./components/CaptureOverlay";
import { RecognizePanel } from "./components/RecognizePanel";
import { TeachPanel } from "./components/TeachPanel";
import { COLORS } from "./landmarks/draw";
import { createTracker, type Tracker } from "./landmarks/tracker";
import { HAND_POINTS, POSE_POINTS, type Frame } from "./landmarks/types";

interface Stats {
  fps: number;
  left: boolean;
  right: boolean;
  pose: boolean;
}

type Tab = "teach" | "recognize" | "camera";

const TABS: { id: Tab; label: string }[] = [
  { id: "teach", label: "Enseñar" },
  { id: "recognize", label: "Reconocer" },
  { id: "camera", label: "Cámara" },
];

/** Números por cuadro: 2 manos × 21 puntos × 3 coords + 33 puntos del cuerpo × 3 coords. */
const VALUES_PER_FRAME = 2 * HAND_POINTS * 3 + POSE_POINTS * 3;
const UI_REFRESH_MS = 150;

export function App() {
  const [tracker, setTracker] = useState<Tracker | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [tab, setTab] = useState<Tab>("teach");
  const lastFrame = useRef<Frame | null>(null);
  const lastUiUpdate = useRef(0);
  const capture = useCapture();
  const { push } = capture;

  useEffect(() => {
    let cancelled = false;
    let created: Tracker | null = null;
    createTracker()
      .then((t) => {
        if (cancelled) t.close();
        else {
          created = t;
          setTracker(t);
        }
      })
      .catch((err: unknown) => {
        console.error(err);
        if (!cancelled) setLoadError(String(err));
      });
    return () => {
      cancelled = true;
      created?.close();
    };
  }, []);

  const handleFrame = useCallback(
    (frame: Frame, { fps, aspect }: FrameInfo) => {
      lastFrame.current = frame;
      push(frame, aspect);
      // No re-renderizar 30 veces por segundo: basta con ~7 veces.
      if (frame.t - lastUiUpdate.current < UI_REFRESH_MS) return;
      lastUiUpdate.current = frame.t;
      setStats({ fps, left: !!frame.leftHand, right: !!frame.rightHand, pose: !!frame.pose });
    },
    [push],
  );

  const ready = !!tracker && !!stats;

  return (
    <div className="app">
      <header className="app__header">
        <h1>Señas Vivas</h1>
        <nav className="tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={t.id === tab ? "tabs__tab tabs__tab--active" : "tabs__tab"}
              onClick={() => setTab(t.id)}
              disabled={capture.phase.kind !== "idle"}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="app__main">
        <CameraView tracker={tracker} onFrame={handleFrame}>
          <CaptureOverlay phase={capture.phase} live={capture.live} />
        </CameraView>

        <aside className="panel">
          <section>
            {loadError ? (
              <p className="error">No se pudieron cargar los modelos: {loadError}</p>
            ) : (
              <ul className="status status--compact">
                <Row label="Cuerpo" ok={!!stats?.pose} />
                <Row label="Izquierda" ok={!!stats?.left} color={COLORS.left} />
                <Row label="Derecha" ok={!!stats?.right} color={COLORS.right} />
                <li className="status__value">{stats ? `${stats.fps.toFixed(0)} c/s` : "cargando…"}</li>
              </ul>
            )}
          </section>

          {tab === "teach" && <TeachPanel capture={capture} ready={ready} />}
          {tab === "recognize" && <RecognizePanel capture={capture} ready={ready} />}
          {tab === "camera" && <CameraPanel tracker={tracker} lastFrame={lastFrame} />}
        </aside>
      </main>
    </div>
  );
}

function CameraPanel({ tracker, lastFrame }: { tracker: Tracker | null; lastFrame: RefObject<Frame | null> }) {
  const [copied, setCopied] = useState(false);
  const copyFrame = async () => {
    if (!lastFrame.current) return;
    await navigator.clipboard.writeText(JSON.stringify(lastFrame.current, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <>
      <section>
        <h2>Qué estás viendo</h2>
        <p>
          Cada cuadro de video se convierte en <strong>{VALUES_PER_FRAME} números</strong>: 21 puntos por mano y 33 del
          cuerpo, cada uno con x, y, z. El video nunca se guarda: una seña es una secuencia de estos cuadros.
        </p>
        <p className="muted small">Modelos: {tracker ? `listos (${tracker.delegate})` : "cargando…"}</p>
        <button onClick={copyFrame} disabled={!tracker}>
          {copied ? "Copiado ✓" : "Copiar cuadro actual (JSON)"}
        </button>
      </section>
      <section>
        <h2>Prueba rápida</h2>
        <ol>
          <li>
            Levanta solo tu mano derecha: debe marcarse <em>Derecha</em> (celeste).
          </li>
          <li>Aléjate y acércate: los puntos deben seguirte.</li>
          <li>Cruza o junta las manos: mira cuándo se pierde el seguimiento.</li>
        </ol>
      </section>
    </>
  );
}

function Row({ label, ok, color }: { label: string; ok: boolean; color?: string }) {
  return (
    <li>
      <span className="dot" style={{ background: ok ? (color ?? "#22c55e") : "#52525b" }} />
      <span className="status__label">{label}</span>
    </li>
  );
}
