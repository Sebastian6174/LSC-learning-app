"""De una grabación (lista de cuadros) a un vector: la representación de una seña.

Cada paso quita una variación que NO cambia el significado de la seña:

1. Unidades cuadradas: MediaPipe da x normalizado por el ancho e y por el alto;
   multiplicamos x (y z) por el aspecto para que una distancia valga lo mismo en
   horizontal y en vertical.
2. Recorte: se descartan los cuadros del principio y del final sin manos (el
   tiempo antes de empezar y después de terminar).
3. Posición y tamaño del cuerpo: el origen es el punto medio entre los hombros y
   la unidad es el ancho de hombros. Así da igual dónde estés frente a la cámara
   o qué tan cerca.
4. Forma de la mano: cada punto se mide desde la muñeca y se divide por el
   tamaño de la palma. Así da igual el tamaño de la mano y dónde esté.
5. Huecos: si la mano no se detectó en algunos cuadros, se interpola (y los
   huecos cortos no cuentan como "la mano desapareció").
6. Velocidad: se remuestrea siempre a N_STEPS cuadros, así una seña rápida y una
   lenta quedan alineadas.

El vector final junta, para cada mano y cada uno de los N_STEPS instantes:
forma (20 puntos x 3), posición de la muñeca respecto al cuerpo (2) y presencia
(1 si la mano se ve). Cada bloque se escala para que pese parecido en la
distancia, sin importar cuántos números tenga.
"""

from __future__ import annotations

from typing import Any

import numpy as np

HAND_POINTS = 21
POSE_POINTS = 33
L_SHOULDER, R_SHOULDER = 11, 12
WRIST, MIDDLE_MCP = 0, 9

N_STEPS = 32
MIN_HAND_FRAMES = 6
# Un hueco de hasta este número de cuadros (~0,25 s a 30 cuadros/s) entre dos
# detecciones es un fallo de MediaPipe, no la mano saliendo de cuadro.
MAX_GAP_FRAMES = 8

# Peso de cada parte en la distancia. Subir W_POSITION hace que importe más
# dónde está la mano; subir W_SHAPE, qué forma tiene.
W_SHAPE = 1.0
W_POSITION = 1.0
W_PRESENCE = 0.5

SHAPE_DIMS = (HAND_POINTS - 1) * 3
FEATURES_PER_HAND = SHAPE_DIMS + 2 + 1
EMBEDDING_DIM = N_STEPS * 2 * FEATURES_PER_HAND

Frame = dict[str, Any]


class SampleError(ValueError):
    """La grabación no sirve. El mensaje se muestra tal cual a la persona."""


def _points(frames: list[Frame], key: str, n: int) -> np.ndarray:
    """(T, n, 3) con NaN en los cuadros donde esa parte no se detectó."""
    out = np.full((len(frames), n, 3), np.nan)
    for i, frame in enumerate(frames):
        pts = frame.get(key)
        if pts and len(pts) >= n:
            out[i] = [[p["x"], p["y"], p["z"]] for p in pts[:n]]
    return out


def _fill_gaps(x: np.ndarray) -> np.ndarray:
    """Rellena cuadros NaN interpolando en el tiempo (extremos: el valor más cercano)."""
    flat = x.reshape(len(x), -1)
    ok = ~np.isnan(flat[:, 0])
    t = np.arange(len(x))
    filled = np.stack([np.interp(t, t[ok], flat[ok, j]) for j in range(flat.shape[1])], axis=1)
    return filled.reshape(x.shape)


def _close_short_gaps(present: np.ndarray, max_gap: int) -> np.ndarray:
    """Marca como presentes los huecos cortos entre dos detecciones."""
    out = present.copy()
    seen = np.flatnonzero(present)
    for a, b in zip(seen[:-1], seen[1:]):
        if 1 < b - a <= max_gap + 1:
            out[a + 1 : b] = True
    return out


def _resample(x: np.ndarray, n: int) -> np.ndarray:
    """Lleva una secuencia de cualquier largo a exactamente n pasos."""
    flat = x.reshape(len(x), -1)
    src = np.linspace(0.0, 1.0, len(x))
    dst = np.linspace(0.0, 1.0, n)
    out = np.stack([np.interp(dst, src, flat[:, j]) for j in range(flat.shape[1])], axis=1)
    return out.reshape((n, *x.shape[1:]))


def _hand_features(hand: np.ndarray, center: np.ndarray, width: float) -> np.ndarray:
    """(T, FEATURES_PER_HAND) para una mano; ceros si nunca se vio."""
    steps = len(hand)
    present = ~np.isnan(hand[:, WRIST, 0])
    if not present.any():
        return np.zeros((steps, FEATURES_PER_HAND))

    wrist = hand[:, WRIST : WRIST + 1, :]
    palm = np.linalg.norm(hand[:, MIDDLE_MCP] - hand[:, WRIST], axis=1)
    shape = (hand[:, 1:, :] - wrist) / np.maximum(palm, 1e-6)[:, None, None]
    position = (hand[:, WRIST, :2] - center) / width

    shape = _fill_gaps(shape).reshape(steps, SHAPE_DIMS)
    position = _fill_gaps(position)
    return np.concatenate(
        [
            shape * (W_SHAPE / np.sqrt(SHAPE_DIMS)),
            position * (W_POSITION / np.sqrt(2)),
            _close_short_gaps(present, MAX_GAP_FRAMES)[:, None].astype(float) * W_PRESENCE,
        ],
        axis=1,
    )


def embed(frames: list[Frame], aspect: float) -> np.ndarray:
    """Convierte una grabación en un vector de EMBEDDING_DIM números.

    `frames` usa el formato del frontend: {t, leftHand, rightHand, pose}, cada
    punto {x, y, z}. `aspect` es ancho / alto del video.
    """
    left = _points(frames, "leftHand", HAND_POINTS)
    right = _points(frames, "rightHand", HAND_POINTS)
    pose = _points(frames, "pose", POSE_POINTS)
    for arr in (left, right, pose):
        arr[..., 0] *= aspect
        arr[..., 2] *= aspect

    has_hand = ~np.isnan(left[:, WRIST, 0]) | ~np.isnan(right[:, WRIST, 0])
    if has_hand.sum() < MIN_HAND_FRAMES:
        raise SampleError("Casi no se vieron las manos. Señar más cerca del centro de la cámara.")
    active = np.flatnonzero(has_hand)
    span = slice(active[0], active[-1] + 1)
    left, right, pose = left[span], right[span], pose[span]

    shoulders = pose[:, [L_SHOULDER, R_SHOULDER], :2]
    seen = ~np.isnan(shoulders[:, 0, 0])
    if not seen.any():
        raise SampleError("No se ven los hombros. Alejarse un poco de la cámara.")
    # El cuerpo casi no se mueve durante una seña: una referencia por grabación
    # (la mediana) es más estable que una por cuadro.
    center = np.median(shoulders[seen].mean(axis=1), axis=0)
    width = float(np.median(np.linalg.norm(shoulders[seen, 0] - shoulders[seen, 1], axis=1)))
    if width < 1e-3:
        raise SampleError("No se pudo medir el ancho de hombros. Ponerse de frente a la cámara.")

    per_frame = np.concatenate(
        [_hand_features(left, center, width), _hand_features(right, center, width)], axis=1
    )
    steps = _resample(per_frame, N_STEPS)
    # Dividir por sqrt(N_STEPS) deja la distancia como un promedio en el tiempo.
    return (steps / np.sqrt(N_STEPS)).reshape(-1)
