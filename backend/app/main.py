"""API de Señas Vivas.

Ejecutar desde backend/:
    ../.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
"""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Iterator
from contextlib import asynccontextmanager, closing
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from . import db, features, recognizer

DEFAULT_DB = Path(__file__).resolve().parent.parent / "data" / "senas.db"


# --- Esquemas ----------------------------------------------------------------


class PointIn(BaseModel):
    x: float
    y: float
    z: float
    visibility: float | None = None


class FrameIn(BaseModel):
    t: float
    leftHand: list[PointIn] | None = None
    rightHand: list[PointIn] | None = None
    pose: list[PointIn] | None = None


class SampleIn(BaseModel):
    """Una grabación: los cuadros y el aspecto (ancho / alto) del video."""

    aspect: float = Field(gt=0.2, lt=5)
    frames: list[FrameIn] = Field(min_length=1, max_length=900)

    def frame_dicts(self) -> list[dict]:
        return [f.model_dump(exclude_none=True) for f in self.frames]


class ExampleIn(SampleIn):
    signer: str = Field(default="anónimo", max_length=60)


class SignIn(BaseModel):
    gloss: str = Field(min_length=1, max_length=40)
    meaning: str = Field(min_length=1, max_length=200)

    @field_validator("gloss")
    @classmethod
    def normalize_gloss(cls, v: str) -> str:
        v = "-".join(v.strip().upper().split())
        if not v:
            raise ValueError("La glosa no puede estar vacía")
        return v

    @field_validator("meaning")
    @classmethod
    def strip_meaning(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("El significado no puede estar vacío")
        return v


class ExampleOut(BaseModel):
    id: int
    signer: str
    n_frames: int
    created_at: str


class SignOut(BaseModel):
    id: int
    gloss: str
    meaning: str
    status: str
    created_at: str
    examples: list[ExampleOut]
    radius: float | None  # None mientras no tenga MIN_EXAMPLES ejemplos


class ExampleAdded(BaseModel):
    example_id: int
    sign: SignOut


class CandidateOut(BaseModel):
    sign_id: int
    gloss: str
    meaning: str
    distance: float
    radius: float
    ratio: float
    within: bool


class RecognizeOut(BaseModel):
    accepted: CandidateOut | None
    ambiguous: bool
    candidates: list[CandidateOut]
    message: str


class ConfigOut(BaseModel):
    encoder_version: str
    min_examples: int
    n_steps: int
    embedding_dim: int


def _candidate(c: recognizer.Candidate) -> CandidateOut:
    return CandidateOut(
        sign_id=c.sign_id, gloss=c.gloss, meaning=c.meaning,
        distance=c.distance, radius=c.radius, ratio=c.ratio, within=c.within,
    )


# --- App ---------------------------------------------------------------------


def get_conn(request: Request) -> Iterator[sqlite3.Connection]:
    """Una conexión por petición: commit al final, rollback si algo falla."""
    with closing(db.connect(request.app.state.db_path)) as conn, conn:
        yield conn


Conn = Annotated[sqlite3.Connection, Depends(get_conn)]


def create_app(db_path: Path | None = None) -> FastAPI:
    path = db_path or Path(os.environ.get("LSC_DB", DEFAULT_DB))

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        db.init(path)
        # Por si cambió la forma de calcular los vectores desde la última vez.
        with closing(db.connect(path)) as conn, conn:
            db.refresh_all_prototypes(conn)
        yield

    app = FastAPI(title="Señas Vivas", lifespan=lifespan)
    app.state.db_path = path

    def require_sign(conn: sqlite3.Connection, sign_id: int) -> dict:
        sign = db.get_sign(conn, sign_id)
        if sign is None:
            raise HTTPException(404, "Seña no encontrada")
        return sign

    @app.get("/api/config", response_model=ConfigOut)
    def config() -> ConfigOut:
        return ConfigOut(
            encoder_version=recognizer.ENCODER_VERSION,
            min_examples=recognizer.MIN_EXAMPLES,
            n_steps=features.N_STEPS,
            embedding_dim=features.EMBEDDING_DIM,
        )

    @app.get("/api/signs", response_model=list[SignOut])
    def list_signs(conn: Conn) -> list[dict]:
        return db.list_signs(conn)

    @app.post("/api/signs", response_model=SignOut, status_code=201)
    def create_sign(body: SignIn, conn: Conn) -> dict:
        try:
            sign_id = db.create_sign(conn, body.gloss, body.meaning)
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"Ya existe una seña con la glosa {body.gloss}") from None
        return require_sign(conn, sign_id)

    @app.delete("/api/signs/{sign_id}", status_code=204)
    def delete_sign(sign_id: int, conn: Conn) -> None:
        if not db.delete_sign(conn, sign_id):
            raise HTTPException(404, "Seña no encontrada")

    @app.post("/api/signs/{sign_id}/examples", response_model=ExampleAdded, status_code=201)
    def add_example(sign_id: int, body: ExampleIn, conn: Conn) -> dict:
        require_sign(conn, sign_id)
        frames = body.frame_dicts()
        try:
            features.embed(frames, body.aspect)  # rechaza grabaciones inservibles antes de guardar
        except features.SampleError as err:
            raise HTTPException(422, str(err)) from None
        example_id = db.add_example(conn, sign_id, body.signer.strip() or "anónimo", body.aspect, frames)
        db.refresh_prototype(conn, sign_id)
        return {"example_id": example_id, "sign": require_sign(conn, sign_id)}

    @app.delete("/api/examples/{example_id}", status_code=204)
    def delete_example(example_id: int, conn: Conn) -> None:
        sign_id = db.delete_example(conn, example_id)
        if sign_id is None:
            raise HTTPException(404, "Ejemplo no encontrado")
        db.refresh_prototype(conn, sign_id)

    @app.post("/api/recognize", response_model=RecognizeOut)
    def recognize(body: SampleIn, conn: Conn) -> RecognizeOut:
        prototypes = db.load_prototypes(conn)
        if not prototypes:
            return RecognizeOut(
                accepted=None, ambiguous=False, candidates=[],
                message=f"Aún no hay señas con {recognizer.MIN_EXAMPLES} ejemplos o más.",
            )
        try:
            vector = features.embed(body.frame_dicts(), body.aspect)
        except features.SampleError as err:
            raise HTTPException(422, str(err)) from None

        decision = recognizer.decide(vector, prototypes)
        if decision.accepted is None:
            message = "No conozco esta seña."
        elif decision.ambiguous:
            message = f"Parece {decision.accepted.gloss}, pero se confunde con {decision.candidates[1].gloss}."
        else:
            message = decision.accepted.gloss
        return RecognizeOut(
            accepted=_candidate(decision.accepted) if decision.accepted else None,
            ambiguous=decision.ambiguous,
            candidates=[_candidate(c) for c in decision.candidates],
            message=message,
        )

    return app


app = create_app()
