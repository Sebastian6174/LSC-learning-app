import type { CapturePhase, LiveState } from "../capture";

export function CaptureOverlay({ phase, live }: { phase: CapturePhase; live: LiveState | null }) {
  if (phase.kind === "countdown") {
    return (
      <div className="overlay">
        <span className="overlay__count" key={phase.seconds}>
          {phase.seconds}
        </span>
      </div>
    );
  }
  if (phase.kind === "recording") {
    return (
      <div className="overlay overlay--recording">
        <span className="overlay__label">● Grabando: haz la seña</span>
        <div className="overlay__bar">
          <div className="overlay__fill" style={{ animationDuration: `${phase.durationMs}ms` }} />
        </div>
      </div>
    );
  }
  if (live === "señando") {
    return (
      <div className="overlay overlay--signing">
        <span className="overlay__label overlay__label--live">● Señando</span>
      </div>
    );
  }
  if (live === "escuchando") {
    return (
      <div className="overlay overlay--listening">
        <span className="overlay__label overlay__label--idle">Escuchando: haz una seña</span>
      </div>
    );
  }
  return null;
}
