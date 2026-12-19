import numpy as np
import pytest

from app import features
from tests.synth import ASPECT, make_frames


def emb(frames):
    return features.embed(frames, ASPECT)


def dist(a, b):
    return float(np.linalg.norm(emb(a) - emb(b)))


def test_dimension():
    assert emb(make_frames("ARRIBA")).shape == (features.EMBEDDING_DIM,)


def test_ignora_donde_esta_la_persona():
    assert np.allclose(emb(make_frames("ARRIBA")), emb(make_frames("ARRIBA", shift=(0.1, -0.05))))


def test_ignora_que_tan_cerca_esta():
    assert np.allclose(emb(make_frames("ARRIBA")), emb(make_frames("ARRIBA", scale=0.8)))


def test_ignora_cuadros_sin_manos_al_inicio_y_al_final():
    assert np.allclose(emb(make_frames("LADO")), emb(make_frames("LADO", idle=10)))


def test_velocidad_cambia_poco_frente_a_otra_sena():
    misma = dist(make_frames("ARRIBA", n=30), make_frames("ARRIBA", n=60))
    otra = dist(make_frames("ARRIBA"), make_frames("LADO"))
    assert misma < 0.05 * otra


def test_interpola_cuadros_perdidos():
    perdida = dist(make_frames("ARRIBA"), make_frames("ARRIBA", drop=(10, 11, 12, 30)))
    otra = dist(make_frames("ARRIBA"), make_frames("LADO"))
    assert perdida < 0.05 * otra


def test_distingue_una_mano_de_dos():
    assert dist(make_frames("DOS"), make_frames("ARRIBA")) > 0.2


def test_rechaza_grabacion_sin_manos():
    with pytest.raises(features.SampleError):
        emb(make_frames("ARRIBA", with_hands=False))


def test_rechaza_grabacion_sin_cuerpo():
    with pytest.raises(features.SampleError):
        emb(make_frames("ARRIBA", with_pose=False))
