import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type Sign } from "../api";
import type { Capture } from "../capture";
import { useSpaceKey } from "../useSpaceKey";

/** Ejemplos recomendados por seña (el backend acepta reconocer desde 3). */
const TARGET_EXAMPLES = 5;
const COUNTDOWN_S = 3;

interface Props {
  capture: Capture;
  ready: boolean;
}

type Notice = { kind: "ok" | "error"; text: string } | null;

export function TeachPanel({ capture, ready }: Props) {
  const [signs, setSigns] = useState<Sign[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [gloss, setGloss] = useState("");
  const [meaning, setMeaning] = useState("");
  const [signer, setSigner] = useState(() => localStorage.getItem("signer") ?? "");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const selected = signs.find((s) => s.id === selectedId) ?? null;

  const fail = (err: unknown) =>
    setNotice({ kind: "error", text: err instanceof ApiError ? err.message : String(err) });

  useEffect(() => {
    api.listSigns().then(setSigns, fail);
  }, []);

  useEffect(() => {
    localStorage.setItem("signer", signer);
  }, [signer]);

  const replace = (sign: Sign) => setSigns((all) => all.map((s) => (s.id === sign.id ? sign : s)));

  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const sign = await api.createSign(gloss, meaning);
      setSigns((all) => [...all, sign].sort((a, b) => a.gloss.localeCompare(b.gloss)));
      setSelectedId(sign.id);
      setGloss("");
      setMeaning("");
      setNotice({ kind: "ok", text: `Seña ${sign.gloss} creada. Ahora grábala ${TARGET_EXAMPLES} veces.` });
    } catch (err) {
      fail(err);
    }
  };

  const record = async () => {
    if (!selected || busy || !ready) return;
    setBusy(true);
    setNotice(null);
    try {
      const sample = await capture.capture(COUNTDOWN_S);
      const { sign } = await api.addExample(selected.id, sample, signer.trim() || "anónimo");
      replace(sign);
      const n = sign.examples.length;
      setNotice({
        kind: "ok",
        text:
          n >= TARGET_EXAMPLES
            ? `Ejemplo ${n} guardado. ${sign.gloss} está lista; puedes probarla en "Reconocer".`
            : `Ejemplo ${n} de ${TARGET_EXAMPLES} guardado.`,
      });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  useSpaceKey(record, !!selected && ready && !busy);

  const removeExample = async (exampleId: number) => {
    if (!selected) return;
    try {
      await api.deleteExample(exampleId);
      const all = await api.listSigns();
      setSigns(all);
    } catch (err) {
      fail(err);
    }
  };

  const removeSign = async (sign: Sign) => {
    if (!confirm(`¿Borrar la seña ${sign.gloss} y sus ${sign.examples.length} ejemplos?`)) return;
    try {
      await api.deleteSign(sign.id);
      setSigns((all) => all.filter((s) => s.id !== sign.id));
      if (selectedId === sign.id) setSelectedId(null);
    } catch (err) {
      fail(err);
    }
  };

  return (
    <>
      <section>
        <h2>Nueva seña</h2>
        <form className="form" onSubmit={create}>
          <label>
            Glosa
            <input value={gloss} onChange={(e) => setGloss(e.target.value)} placeholder="DOLOR" required />
          </label>
          <label>
            Significado
            <input value={meaning} onChange={(e) => setMeaning(e.target.value)} placeholder="dolor" required />
          </label>
          <button type="submit">Crear seña</button>
        </form>
        <label className="form__inline">
          Quién graba
          <input value={signer} onChange={(e) => setSigner(e.target.value)} placeholder="tu nombre" />
        </label>
      </section>

      {selected && (
        <section>
          <h2>Grabar {selected.gloss}</h2>
          <p className="muted">«{selected.meaning}»</p>
          <Dots count={selected.examples.length} />
          <button className="primary" onClick={record} disabled={busy || !ready}>
            {busy ? "Grabando…" : `Grabar ejemplo ${selected.examples.length + 1} (espacio)`}
          </button>
          <p className="muted small">
            Cuenta regresiva de {COUNTDOWN_S} s y luego 2,5 s de grabación. Varía un poco la posición y la velocidad
            entre ejemplos: así el sistema aprende qué variaciones aceptar.
          </p>
          {selected.radius !== null ? (
            <p className="small">
              Lista para reconocer · radio {selected.radius.toFixed(3)}
            </p>
          ) : (
            <p className="small muted">Se puede reconocer desde el ejemplo 3.</p>
          )}
          {selected.examples.length > 0 && (
            <ul className="chips">
              {selected.examples.map((ex, i) => (
                <li key={ex.id} title={`${ex.signer} · ${ex.n_frames} cuadros`}>
                  #{i + 1}
                  <button className="chip__x" onClick={() => removeExample(ex.id)} aria-label="Borrar ejemplo">
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {notice && <p className={notice.kind === "error" ? "notice notice--error" : "notice"}>{notice.text}</p>}

      <section>
        <h2>Señas ({signs.length})</h2>
        {signs.length === 0 ? (
          <p className="muted">Aún no hay señas. Crea la primera arriba.</p>
        ) : (
          <ul className="signs">
            {signs.map((s) => (
              <li key={s.id} className={s.id === selectedId ? "signs__item signs__item--active" : "signs__item"}>
                <button className="signs__pick" onClick={() => setSelectedId(s.id)}>
                  <strong>{s.gloss}</strong>
                  <span className="muted">
                    {s.examples.length} ej. · {s.radius !== null ? "lista" : "incompleta"} · {s.status}
                  </span>
                </button>
                <button className="signs__delete" onClick={() => removeSign(s)} aria-label={`Borrar ${s.gloss}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Dots({ count }: { count: number }) {
  const total = Math.max(TARGET_EXAMPLES, count);
  return (
    <div className="dots" aria-label={`${count} de ${TARGET_EXAMPLES} ejemplos`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < count ? "dots__dot dots__dot--on" : "dots__dot"} />
      ))}
    </div>
  );
}
