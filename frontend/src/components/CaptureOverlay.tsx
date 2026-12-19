import type { CapturePhase } from "../capture";

export function CaptureOverlay({ phase }: { phase: CapturePhase }) {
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
  return null;
}
