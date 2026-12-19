"""Mide qué tan bien reconoce el sistema las señas grabadas.

Ejecutar desde backend/:
    ../.venv/Scripts/python -m scripts.evaluate

Dos pruebas, ninguna usa la grabación que evalúa para construir su prototipo:

1. Señas conocidas (dejar uno fuera): cada ejemplo se saca de su seña, se
   recalcula el prototipo con los demás y se intenta reconocer.
2. Señas desconocidas (dejar una seña fuera): cada seña se borra entera y sus
   ejemplos se presentan al sistema. Lo correcto es responder "no conozco".
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from contextlib import closing
from pathlib import Path

import numpy as np

from app import db, features, recognizer
from app.main import DEFAULT_DB


def load(conn) -> dict[str, tuple[str, np.ndarray]]:
    """{glosa: (significado, vectores de sus ejemplos)}."""
    out = {}
    for sign in db.list_signs(conn):
        rows = conn.execute(
            "SELECT aspect, frames FROM examples WHERE sign_id = ? ORDER BY id", (sign["id"],)
        ).fetchall()
        embs = []
        for r in rows:
            try:
                embs.append(features.embed(json.loads(r["frames"]), r["aspect"]))
            except features.SampleError as err:
                print(f"  (se omite un ejemplo de {sign['gloss']}: {err})")
        if embs:
            out[sign["gloss"]] = (sign["meaning"], np.stack(embs))
    return out


def prototypes_from(data, skip=None, replace=None) -> list[recognizer.Prototype]:
    """Prototipos de todas las señas, opcionalmente sin una (skip) o con otros
    ejemplos para una (replace = (glosa, vectores))."""
    protos = []
    for i, (gloss, (meaning, embs)) in enumerate(data.items()):
        if gloss == skip:
            continue
        if replace is not None and gloss == replace[0]:
            embs = replace[1]
        if len(embs) < recognizer.MIN_EXAMPLES:
            continue
        vector, radius = recognizer.build_prototype(embs)
        protos.append(recognizer.Prototype(i, gloss, meaning, vector, radius))
    return protos


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    args = parser.parse_args()

    with closing(db.connect(args.db)) as conn:
        data = load(conn)

    usable = {g: v for g, v in data.items() if len(v[1]) > recognizer.MIN_EXAMPLES}
    print(f"Señas: {len(data)}  ·  evaluables (más de {recognizer.MIN_EXAMPLES} ejemplos): {len(usable)}")
    if len(usable) < 2:
        print("Graba al menos 2 señas con 4 ejemplos o más para evaluar.")
        return

    # 1. Señas conocidas ---------------------------------------------------
    nearest_ok = accepted_ok = rejected = accepted_wrong = 0
    confusions: Counter[tuple[str, str]] = Counter()
    own_ratio, other_ratio = [], []
    total = 0
    for gloss, (_, embs) in usable.items():
        for i in range(len(embs)):
            rest = np.delete(embs, i, axis=0)
            protos = prototypes_from(data, replace=(gloss, rest))
            d = recognizer.decide(embs[i], protos, top=len(protos))
            total += 1
            ranked = d.candidates
            nearest_ok += ranked[0].gloss == gloss
            if d.accepted is None:
                rejected += 1
            elif d.accepted.gloss == gloss:
                accepted_ok += 1
            else:
                accepted_wrong += 1
                confusions[(gloss, d.accepted.gloss)] += 1
            own = next(c for c in ranked if c.gloss == gloss)
            others = [c for c in ranked if c.gloss != gloss]
            own_ratio.append(own.ratio)
            if others:
                other_ratio.append(others[0].ratio)

    pct = lambda n, d: f"{100 * n / d:5.1f} %"  # noqa: E731
    print(f"\n1. Señas conocidas ({total} grabaciones, dejando cada una fuera)")
    print(f"   El más cercano es el correcto:      {pct(nearest_ok, total)}")
    print(f"   Reconocida correctamente:           {pct(accepted_ok, total)}")
    print(f"   Rechazada ('no conozco'):           {pct(rejected, total)}")
    print(f"   Confundida con otra seña:           {pct(accepted_wrong, total)}")
    for (a, b), n in confusions.most_common(5):
        print(f"     {a} → {b}: {n} vez/veces")

    # 2. Señas desconocidas --------------------------------------------------
    false_accept, n_unknown = 0, 0
    for gloss, (_, embs) in data.items():
        protos = prototypes_from(data, skip=gloss)
        if not protos:
            continue
        for e in embs:
            n_unknown += 1
            if recognizer.decide(e, protos).accepted is not None:
                false_accept += 1
    print(f"\n2. Señas desconocidas ({n_unknown} grabaciones de señas que se sacaron del banco)")
    print(f"   Dijo 'no conozco' (correcto):       {pct(n_unknown - false_accept, n_unknown)}")
    print(f"   La confundió con una conocida:      {pct(false_accept, n_unknown)}")

    # Calibración ---------------------------------------------------------
    print("\nCalibración (distancia / radio; < 1 = dentro del radio)")
    print(f"   A su propia seña:   mediana {np.median(own_ratio):.2f}  ·  peor {np.max(own_ratio):.2f}")
    if other_ratio:
        print(f"   A la seña ajena más cercana: mediana {np.median(other_ratio):.2f}  ·  mejor {np.min(other_ratio):.2f}")
    print(
        "   Si se rechazan muchas conocidas, sube RADIUS_MARGIN en app/recognizer.py;\n"
        "   si se aceptan desconocidas, bájalo."
    )


if __name__ == "__main__":
    main()
