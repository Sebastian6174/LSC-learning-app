"""Base de datos SQLite: señas, ejemplos grabados y prototipos.

Se guardan siempre los puntos crudos de cada ejemplo. Los prototipos son
derivados: si cambia la forma de calcular el vector, se recalculan sin volver a
grabar nada.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any

import numpy as np

from . import features, recognizer

SCHEMA = """
CREATE TABLE IF NOT EXISTS signs (
    id         INTEGER PRIMARY KEY,
    gloss      TEXT NOT NULL UNIQUE,
    meaning    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'pendiente',  -- 'pendiente' | 'validada'
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS examples (
    id         INTEGER PRIMARY KEY,
    sign_id    INTEGER NOT NULL REFERENCES signs(id) ON DELETE CASCADE,
    signer     TEXT NOT NULL,
    aspect     REAL NOT NULL,
    n_frames   INTEGER NOT NULL,
    frames     TEXT NOT NULL,  -- JSON: lista de cuadros tal como los manda el frontend
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS prototypes (
    sign_id         INTEGER NOT NULL REFERENCES signs(id) ON DELETE CASCADE,
    encoder_version TEXT NOT NULL,
    vector          BLOB NOT NULL,  -- float32
    radius          REAL NOT NULL,
    n_examples      INTEGER NOT NULL,
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sign_id, encoder_version)
);
"""


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init(path: Path) -> None:
    with closing(connect(path)) as conn:
        conn.executescript(SCHEMA)


# --- Señas -----------------------------------------------------------------


def list_signs(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    signs = [dict(r) for r in conn.execute("SELECT * FROM signs ORDER BY gloss")]
    examples = conn.execute(
        "SELECT id, sign_id, signer, n_frames, created_at FROM examples ORDER BY id"
    ).fetchall()
    protos = {
        r["sign_id"]: r["radius"]
        for r in conn.execute(
            "SELECT sign_id, radius FROM prototypes WHERE encoder_version = ?",
            (recognizer.ENCODER_VERSION,),
        )
    }
    by_sign: dict[int, list[dict[str, Any]]] = {s["id"]: [] for s in signs}
    for e in examples:
        by_sign[e["sign_id"]].append({k: e[k] for k in ("id", "signer", "n_frames", "created_at")})
    for s in signs:
        s["examples"] = by_sign[s["id"]]
        s["radius"] = protos.get(s["id"])
    return signs


def get_sign(conn: sqlite3.Connection, sign_id: int) -> dict[str, Any] | None:
    return next((s for s in list_signs(conn) if s["id"] == sign_id), None)


def create_sign(conn: sqlite3.Connection, gloss: str, meaning: str) -> int:
    cur = conn.execute("INSERT INTO signs (gloss, meaning) VALUES (?, ?)", (gloss, meaning))
    return int(cur.lastrowid)


def delete_sign(conn: sqlite3.Connection, sign_id: int) -> bool:
    return conn.execute("DELETE FROM signs WHERE id = ?", (sign_id,)).rowcount > 0


# --- Ejemplos ----------------------------------------------------------------


def add_example(
    conn: sqlite3.Connection, sign_id: int, signer: str, aspect: float, frames: list[dict[str, Any]]
) -> int:
    cur = conn.execute(
        "INSERT INTO examples (sign_id, signer, aspect, n_frames, frames) VALUES (?, ?, ?, ?, ?)",
        (sign_id, signer, aspect, len(frames), json.dumps(frames, separators=(",", ":"))),
    )
    return int(cur.lastrowid)


def delete_example(conn: sqlite3.Connection, example_id: int) -> int | None:
    """Borra un ejemplo y devuelve el id de su seña (None si no existía)."""
    row = conn.execute("SELECT sign_id FROM examples WHERE id = ?", (example_id,)).fetchone()
    if row is None:
        return None
    conn.execute("DELETE FROM examples WHERE id = ?", (example_id,))
    return int(row["sign_id"])


def example_embeddings(conn: sqlite3.Connection, sign_id: int) -> np.ndarray:
    rows = conn.execute(
        "SELECT aspect, frames FROM examples WHERE sign_id = ? ORDER BY id", (sign_id,)
    ).fetchall()
    if not rows:
        return np.zeros((0, features.EMBEDDING_DIM))
    return np.stack([features.embed(json.loads(r["frames"]), r["aspect"]) for r in rows])


# --- Prototipos --------------------------------------------------------------


def refresh_prototype(conn: sqlite3.Connection, sign_id: int) -> None:
    """Recalcula el prototipo de una seña a partir de todos sus ejemplos."""
    embeddings = example_embeddings(conn, sign_id)
    if len(embeddings) < recognizer.MIN_EXAMPLES:
        conn.execute("DELETE FROM prototypes WHERE sign_id = ?", (sign_id,))
        return
    vector, radius = recognizer.build_prototype(embeddings)
    conn.execute(
        """INSERT INTO prototypes (sign_id, encoder_version, vector, radius, n_examples)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (sign_id, encoder_version) DO UPDATE SET
             vector = excluded.vector, radius = excluded.radius,
             n_examples = excluded.n_examples, updated_at = datetime('now')""",
        (sign_id, recognizer.ENCODER_VERSION, vector.astype(np.float32).tobytes(), radius, len(embeddings)),
    )


def refresh_all_prototypes(conn: sqlite3.Connection) -> None:
    for row in conn.execute("SELECT id FROM signs").fetchall():
        refresh_prototype(conn, row["id"])


def load_prototypes(conn: sqlite3.Connection) -> list[recognizer.Prototype]:
    rows = conn.execute(
        """SELECT p.sign_id, s.gloss, s.meaning, p.vector, p.radius
           FROM prototypes p JOIN signs s ON s.id = p.sign_id
           WHERE p.encoder_version = ?""",
        (recognizer.ENCODER_VERSION,),
    ).fetchall()
    return [
        recognizer.Prototype(
            r["sign_id"], r["gloss"], r["meaning"],
            np.frombuffer(r["vector"], dtype=np.float32).astype(np.float64), r["radius"],
        )
        for r in rows
    ]
