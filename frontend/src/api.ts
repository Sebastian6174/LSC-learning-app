import type { Frame } from "./landmarks/types";

export interface Example {
  id: number;
  signer: string;
  n_frames: number;
  created_at: string;
}

export interface Sign {
  id: number;
  gloss: string;
  meaning: string;
  status: "pendiente" | "validada";
  created_at: string;
  examples: Example[];
  /** null mientras la seña no tenga suficientes ejemplos para reconocerse. */
  radius: number | null;
}

export interface Candidate {
  sign_id: number;
  gloss: string;
  meaning: string;
  distance: number;
  radius: number;
  /** distancia / radio: menor que 1 significa dentro del radio. */
  ratio: number;
  within: boolean;
}

export interface Recognition {
  accepted: Candidate | null;
  ambiguous: boolean;
  candidates: Candidate[];
  message: string;
}

export interface Sample {
  frames: Frame[];
  /** ancho / alto del video. */
  aspect: number;
}

export class ApiError extends Error {}

// 4 decimales bastan (una décima de píxel) y reducen el JSON a la mitad.
const round = (_key: string, v: unknown) => (typeof v === "number" ? Math.round(v * 1e4) / 1e4 : v);

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body, round),
    });
  } catch {
    throw new ApiError("No hay conexión con el backend. ¿Está corriendo en el puerto 8000?");
  }
  if (!res.ok) {
    let detail = `Error ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") detail = data.detail;
      else if (Array.isArray(data.detail)) detail = data.detail.map((d: { msg: string }) => d.msg).join("; ");
    } catch {
      if (res.status >= 500) detail = "No hay conexión con el backend. ¿Está corriendo en el puerto 8000?";
    }
    throw new ApiError(detail);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  listSigns: () => request<Sign[]>("GET", "/signs"),
  createSign: (gloss: string, meaning: string) => request<Sign>("POST", "/signs", { gloss, meaning }),
  deleteSign: (id: number) => request<void>("DELETE", `/signs/${id}`),
  addExample: (signId: number, sample: Sample, signer: string) =>
    request<{ example_id: number; sign: Sign }>("POST", `/signs/${signId}/examples`, { ...sample, signer }),
  deleteExample: (id: number) => request<void>("DELETE", `/examples/${id}`),
  recognize: (sample: Sample) => request<Recognition>("POST", "/recognize", sample),
};
