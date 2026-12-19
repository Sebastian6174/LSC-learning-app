"""Prototipos y reconocimiento: el "aprendizaje" de una seña nueva.

Aprender una seña = guardar el promedio de los vectores de sus ejemplos (el
prototipo) y un radio. Reconocer = buscar el prototipo más cercano y aceptarlo
solo si la grabación cae dentro de su radio. No se entrena ningún modelo.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# Cambia cuando cambie features.embed (o en la Etapa 5, el codificador):
# los prototipos guardados con otra versión se recalculan.
ENCODER_VERSION = "baseline-v1"

MIN_EXAMPLES = 3
# El radio es el ejemplo propio más lejano (medido contra el promedio de los
# demás) más este margen. Ajustar con scripts/evaluate.py.
RADIUS_MARGIN = 1.25
RADIUS_FLOOR = 0.10
# Si el segundo candidato está a menos de 15 % más de distancia que el primero,
# se marca como dudoso.
AMBIGUITY_RATIO = 1.15


@dataclass
class Prototype:
    sign_id: int
    gloss: str
    meaning: str
    vector: np.ndarray
    radius: float


@dataclass
class Candidate:
    sign_id: int
    gloss: str
    meaning: str
    distance: float
    radius: float

    @property
    def ratio(self) -> float:
        """Distancia relativa al radio: < 1 significa dentro."""
        return self.distance / self.radius

    @property
    def within(self) -> bool:
        return self.distance <= self.radius


@dataclass
class Decision:
    accepted: Candidate | None
    ambiguous: bool
    candidates: list[Candidate]


def leave_one_out_distances(embeddings: np.ndarray) -> np.ndarray:
    """Distancia de cada ejemplo al promedio de los OTROS ejemplos.

    Medir contra el promedio que incluye al propio ejemplo subestima la
    variación: el ejemplo "jala" el promedio hacia sí mismo.
    """
    k = len(embeddings)
    total = embeddings.sum(axis=0)
    others = (total[None, :] - embeddings) / (k - 1)
    return np.linalg.norm(embeddings - others, axis=1)


def build_prototype(embeddings: np.ndarray) -> tuple[np.ndarray, float]:
    """(prototipo, radio) a partir de los vectores (k, D) de los ejemplos de una seña."""
    if len(embeddings) < MIN_EXAMPLES:
        raise ValueError(f"Se necesitan al menos {MIN_EXAMPLES} ejemplos")
    vector = embeddings.mean(axis=0)
    radius = max(RADIUS_FLOOR, RADIUS_MARGIN * float(leave_one_out_distances(embeddings).max()))
    return vector, radius


def rank(vector: np.ndarray, prototypes: list[Prototype]) -> list[Candidate]:
    """Todos los prototipos, del más cercano al más lejano."""
    candidates = [
        Candidate(p.sign_id, p.gloss, p.meaning, float(np.linalg.norm(vector - p.vector)), p.radius)
        for p in prototypes
    ]
    return sorted(candidates, key=lambda c: c.distance)


def decide(vector: np.ndarray, prototypes: list[Prototype], top: int = 3) -> Decision:
    ranked = rank(vector, prototypes)
    if not ranked or not ranked[0].within:
        return Decision(None, False, ranked[:top])
    best = ranked[0]
    ambiguous = (
        len(ranked) > 1
        and ranked[1].within
        and ranked[1].distance <= best.distance * AMBIGUITY_RATIO
    )
    return Decision(best, ambiguous, ranked[:top])
