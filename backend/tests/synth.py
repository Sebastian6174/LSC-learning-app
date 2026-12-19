"""Señas sintéticas para las pruebas: cuerpo y manos simulados, sin cámara.

Se generan en unidades "cuadradas" y al final x se divide por el aspecto, que
es lo que entrega MediaPipe.
"""

from __future__ import annotations

import numpy as np

ASPECT = 16 / 9
CENTER = np.array([0.9, 0.55])  # punto medio entre hombros (unidades cuadradas)
HALF_SHOULDERS = 0.13


def _hand_shape(kind: str) -> np.ndarray:
    """21 puntos (x, y, z) relativos a la muñeca."""
    pts = np.zeros((21, 3))
    angles = np.radians([-60, -25, -8, 8, 25])  # pulgar..meñique, hacia arriba
    length = 0.025 if kind == "abierta" else 0.010
    for finger, angle in enumerate(angles):
        base = 1 + finger * 4
        for joint in range(4):
            r = 0.035 + length * (joint + 1)
            if kind == "puño" and finger > 0:
                r = 0.035 + 0.008 * (1 if joint % 2 else 2)
            pts[base + joint] = [np.sin(angle) * r, -np.cos(angle) * r, -0.005 * joint]
    return pts


def _wrist_path(sign: str, s: np.ndarray) -> dict[str, np.ndarray]:
    """Trayectoria de cada muñeca para s en [0, 1]."""
    one = np.ones_like(s)
    if sign == "ARRIBA":
        return {"right": np.stack([CENTER[0] - 0.08 * one, CENTER[1] + 0.20 - 0.35 * s], 1)}
    if sign == "LADO":
        return {"right": np.stack([CENTER[0] - 0.25 + 0.30 * s, CENTER[1] + 0.10 * one], 1)}
    if sign == "DOS":
        return {
            "right": np.stack([CENTER[0] - 0.12 * one, CENTER[1] + 0.15 - 0.03 * s], 1),
            "left": np.stack([CENTER[0] + 0.12 * one, CENTER[1] + 0.15 - 0.03 * s], 1),
        }
    if sign == "CIRCULO":
        a = 2 * np.pi * s
        return {"right": np.stack([CENTER[0] - 0.1 + 0.12 * np.cos(a), CENTER[1] + 0.12 * np.sin(a)], 1)}
    raise ValueError(sign)


SHAPES = {"ARRIBA": "abierta", "LADO": "puño", "DOS": "abierta", "CIRCULO": "abierta"}


def make_frames(
    sign: str,
    n: int = 45,
    shift: tuple[float, float] = (0.0, 0.0),
    scale: float = 1.0,
    noise: float = 0.0,
    idle: int = 0,
    drop: tuple[int, ...] = (),
    with_pose: bool = True,
    with_hands: bool = True,
    rng: np.random.Generator | None = None,
) -> list[dict]:
    rng = rng or np.random.default_rng(0)
    paths = _wrist_path(sign, np.linspace(0, 1, n))
    shape = _hand_shape(SHAPES[sign])
    anchor = np.array([0.9, 0.5])

    def place(xy: np.ndarray) -> np.ndarray:
        return (xy - anchor) * scale + anchor + np.asarray(shift)

    def to_points(arr: np.ndarray, visibility: bool = False) -> list[dict]:
        arr = arr + rng.normal(0, noise, arr.shape) if noise else arr
        pts = []
        for x, y, z in arr:
            p = {"x": float(x / ASPECT), "y": float(y), "z": float(z / ASPECT)}
            if visibility:
                p["visibility"] = 0.99
            pts.append(p)
        return pts

    pose = np.zeros((33, 3))
    pose[:, :2] = CENTER + [0, -0.2]  # cara y el resto: cerca de la cabeza
    pose[11, :2] = CENTER + [HALF_SHOULDERS, 0]
    pose[12, :2] = CENTER - [HALF_SHOULDERS, 0]
    pose[23, :2] = CENTER + [0.1, 0.4]
    pose[24, :2] = CENTER + [-0.1, 0.4]
    pose_placed = pose.copy()
    pose_placed[:, :2] = place(pose[:, :2])

    blank = {"leftHand": None, "rightHand": None, "pose": to_points(pose_placed, True) if with_pose else None}
    frames = [dict(blank, t=float(i * 33)) for i in range(idle)]
    for i in range(n):
        frame: dict = {"t": float((idle + i) * 33), "leftHand": None, "rightHand": None}
        frame["pose"] = to_points(pose_placed, True) if with_pose else None
        if with_hands and i not in drop:
            for side, path in paths.items():
                hand = shape.copy()
                if side == "left":
                    hand[:, 0] *= -1
                hand[:, :2] = place(path[i] + hand[:, :2])
                hand[:, 2] *= scale
                frame[f"{side}Hand"] = to_points(hand)
        frames.append(frame)
    frames += [dict(blank, t=float((idle + n + i) * 33)) for i in range(idle)]
    return frames


def random_example(sign: str, rng: np.random.Generator) -> list[dict]:
    """Una repetición realista: otra velocidad, otra posición, otro tamaño, con ruido."""
    return make_frames(
        sign,
        n=int(rng.integers(35, 60)),
        shift=tuple(rng.normal(0, 0.05, 2)),
        scale=float(rng.uniform(0.85, 1.15)),
        noise=0.004,
        idle=int(rng.integers(0, 8)),
        rng=rng,
    )
