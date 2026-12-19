import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Candidate, type Recognition, type Sample } from "../api";
import type { Capture } from "../capture";
import { DEFAULT_OPTIONS, Segmenter, type SegmenterStatus } from "../segmenter";
import { useSpaceKey } from "../useSpaceKey";

const COUNTDOWN_S = 1;
const STATUS_REFRESH_MS = 120;

type Mode = "boton" | "pausas";

interface Entry {
  id: number;
  /** null: se detectó una seña pero no se reconoció. */
  gloss: string | null;
}

interface Props {
  capture: Capture;
  ready: boolean;
}

export function RecognizePanel({ capture, ready }: Props) {
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("recognizeMode") as Mode) ?? "boton");
  const [result, setResult] = useState<Recognition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [history, setHistory] = useState<Entry[]>([]);
  const nextId = useRef(0);

  useEffect(() => {
    localStorage.setItem("recognizeMode", mode);
  }, [mode]);

  const show = useCallback((r: Recognition) => {
    setResult(r);
    setError(null);
    setHistory((h) => [...h, { id: nextId.current++, gloss: r.accepted?.gloss ?? null }]);
  }, []);

  const fail = useCallback((err: unknown) => {
    setError(err instanceof ApiError ? err.message : String(err));
  }, []);

  const recognizeOnce = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      const sample = await capture.capture(COUNTDOWN_S);
      show(await api.recognize(sample));
    } catch (err) {
      setResult(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const toggleListening = () => setListening((l) => !l);

  useSpaceKey(mode === "boton" ? recognizeOnce : toggleListening, ready && !busy);

  return (
    <>
      <section>
        <h2>Reconocer</h2>
        <div className="segmented">
          {(["boton", "pausas"] as const).map((m) => (
            <button
              key={m}
              className={m === mode ? "segmented__option segmented__option--active" : "segmented__option"}
              onClick={() => {
                setListening(false);
                setMode(m);
              }}
              disabled={busy}
            >
              {m === "boton" ? "Con botón" : "Por pausas"}
            </button>
          ))}
        </div>

        {mode === "boton" ? (
          <>
            <button className="primary" onClick={recognizeOnce} disabled={busy || !ready}>
              {busy ? "Grabando…" : "Reconocer seña (espacio)"}
            </button>
            <p className="muted small">Cuenta regresiva de 1 s y luego 2,5 s de grabación.</p>
          </>
        ) : (
          <>
            <button className="primary" onClick={toggleListening} disabled={!ready}>
              {listening ? "Dejar de escuchar (espacio)" : "Empezar a escuchar (espacio)"}
            </button>
            <p className="muted small">
              Haz una seña tras otra. Entre señas, baja las manos o déjalas quietas medio segundo.
            </p>
          </>
        )}
      </section>

      {mode === "pausas" && listening && (
        <LiveSegmenter capture={capture} onResult={show} onError={fail} />
      )}

      {error && <p className="notice notice--error">{error}</p>}

      {result && (
        <section>
          <h2>Resultado</h2>
          {result.accepted ? (
            <div className="result">
              <span className="result__gloss">{result.accepted.gloss}</span>
              <span className="muted">«{result.accepted.meaning}»</span>
              {result.ambiguous && <p className="notice notice--warn">{result.message}</p>}
            </div>
          ) : (
            <div className="result">
              <span className="result__gloss result__gloss--unknown">No conozco esta seña</span>
              {result.candidates.length === 0 && <span className="muted">{result.message}</span>}
            </div>
          )}
          {result.candidates.length > 0 && (
            <>
              <h3>Más cercanas</h3>
              <ul className="candidates">
                {result.candidates.map((c) => (
                  <CandidateRow key={c.sign_id} c={c} />
                ))}
              </ul>
              <p className="muted small">
                La línea es el radio de cada seña: si la barra no llega a la línea, la grabación cae dentro.
              </p>
            </>
          )}
        </section>
      )}

      {history.length > 0 && (
        <section>
          <h2>Secuencia</h2>
          <p className="history">
            {history.map((e) =>
              e.gloss ? (
                <span key={e.id}>{e.gloss} </span>
              ) : (
                <span key={e.id} className="history__unknown" title="Se detectó una seña, pero no se reconoció">
                  ¿?{" "}
                </span>
              ),
            )}
          </p>
          <button onClick={() => setHistory([])}>Borrar</button>
        </section>
      )}
    </>
  );
}

type LastEvent = { kind: "ok" | "warn"; text: string } | null;

/**
 * Mientras está montado, segmenta los cuadros de la cámara y manda cada seña
 * detectada a reconocer, en orden.
 */
function LiveSegmenter({
  capture,
  onResult,
  onError,
}: {
  capture: Capture;
  onResult: (r: Recognition) => void;
  onError: (err: unknown) => void;
}) {
  const [status, setStatus] = useState<SegmenterStatus>({ signing: false, active: false, speed: 0 });
  const [last, setLast] = useState<LastEvent>(null);
  const [pending, setPending] = useState(0);
  const { subscribe, setLive } = capture;

  // Las funciones de arriba cambian en cada render; el efecto usa siempre las últimas.
  const callbacks = useRef({ onResult, onError });
  useEffect(() => {
    callbacks.current = { onResult, onError };
  }, [onResult, onError]);

  useEffect(() => {
    const segmenter = new Segmenter();
    let alive = true;
    // Una petición a la vez, para que la secuencia salga en el orden en que se señó.
    let queue = Promise.resolve();
    let lastUi = 0;

    const recognize = (sample: Sample) => {
      setPending((n) => n + 1);
      queue = queue
        .then(() => api.recognize(sample))
        .then(
          (r) => {
            if (alive) callbacks.current.onResult(r);
          },
          (err) => {
            if (alive) callbacks.current.onError(err);
          },
        )
        .finally(() => {
          if (alive) setPending((n) => n - 1);
        });
    };

    const unsubscribe = subscribe((frame, aspect) => {
      const event = segmenter.push(frame, aspect);
      if (event?.kind === "start") setLive("señando");
      if (event?.kind === "segment") {
        setLive("escuchando");
        const s = (event.durationMs / 1000).toFixed(1).replace(".", ",");
        setLast({ kind: "ok", text: `Seña detectada (${s} s, fin por ${event.reason === "reposo" ? "reposo" : "pausa"}).` });
        recognize({ frames: event.frames, aspect: event.aspect });
      }
      if (event?.kind === "discarded") {
        setLive("escuchando");
        setLast({
          kind: "warn",
          text:
            event.reason === "corta"
              ? "Movimiento muy corto: no se tomó como seña."
              : "Seña demasiado larga: haz una pausa entre seña y seña.",
        });
      }
      if (frame.t - lastUi >= STATUS_REFRESH_MS) {
        lastUi = frame.t;
        setStatus(segmenter.status());
      }
    });

    setLive("escuchando");
    return () => {
      alive = false;
      unsubscribe();
      setLive(null);
    };
  }, [subscribe, setLive]);

  // Barra de velocidad: de 0 a 2 veces el umbral de arranque.
  const max = DEFAULT_OPTIONS.moveSpeed * 2;
  const pct = (v: number) => `${Math.min(v / max, 1) * 100}%`;

  return (
    <section>
      <h2>Escuchando</h2>
      <div className="live">
        <span className={status.signing ? "live__state live__state--on" : "live__state"}>
          {status.signing ? "● Señando" : status.active ? "Manos arriba" : "En reposo"}
        </span>
        {pending > 0 && <span className="muted small">reconociendo…</span>}
      </div>
      <div className="speed" title="Velocidad de las manos">
        <div className="speed__fill" style={{ width: pct(status.speed) }} />
        <div className="speed__mark speed__mark--still" style={{ left: pct(DEFAULT_OPTIONS.stillSpeed) }} />
        <div className="speed__mark" style={{ left: pct(DEFAULT_OPTIONS.moveSpeed) }} />
      </div>
      <p className="muted small">
        Velocidad de las manos. Pasar la marca blanca empieza una seña; quedarse bajo la gris medio segundo la termina.
      </p>
      {last && <p className={last.kind === "ok" ? "muted small" : "notice notice--warn"}>{last.text}</p>}
    </section>
  );
}

function CandidateRow({ c }: { c: Candidate }) {
  // La barra va de 0 a 2 radios; la línea a la mitad marca el radio.
  const fill = Math.min(c.ratio / 2, 1) * 100;
  return (
    <li className="candidate">
      <span className="candidate__gloss">{c.gloss}</span>
      <div className="candidate__bar">
        <div className={c.within ? "candidate__fill candidate__fill--in" : "candidate__fill"} style={{ width: `${fill}%` }} />
        <div className="candidate__radius" />
      </div>
      <span className="candidate__value">{c.ratio.toFixed(2)}</span>
    </li>
  );
}
