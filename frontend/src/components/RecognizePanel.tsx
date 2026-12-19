import { useState } from "react";
import { api, ApiError, type Candidate, type Recognition } from "../api";
import type { Capture } from "../capture";
import { useSpaceKey } from "../useSpaceKey";

const COUNTDOWN_S = 1;

interface Props {
  capture: Capture;
  ready: boolean;
}

export function RecognizePanel({ capture, ready }: Props) {
  const [result, setResult] = useState<Recognition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<string[]>([]);

  const recognize = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      const sample = await capture.capture(COUNTDOWN_S);
      const r = await api.recognize(sample);
      setResult(r);
      if (r.accepted) setHistory((h) => [...h, r.accepted!.gloss]);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  useSpaceKey(recognize, ready && !busy);

  return (
    <>
      <section>
        <h2>Reconocer</h2>
        <button className="primary" onClick={recognize} disabled={busy || !ready}>
          {busy ? "Grabando…" : "Reconocer seña (espacio)"}
        </button>
        <p className="muted small">Cuenta regresiva de 1 s y luego 2,5 s de grabación.</p>
      </section>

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
          <p className="history">{history.join(" ")}</p>
          <button onClick={() => setHistory([])}>Borrar</button>
        </section>
      )}
    </>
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
