import numpy as np

from app import features, recognizer
from tests.synth import ASPECT, random_example

KNOWN = ["ARRIBA", "LADO", "DOS"]


def prototypes(rng, k=5):
    protos = []
    for i, sign in enumerate(KNOWN):
        embs = np.stack([features.embed(random_example(sign, rng), ASPECT) for _ in range(k)])
        vector, radius = recognizer.build_prototype(embs)
        protos.append(recognizer.Prototype(i, sign, sign.lower(), vector, radius))
    return protos


def test_leave_one_out_igual_al_calculo_directo():
    rng = np.random.default_rng(1)
    embs = rng.normal(size=(5, 8))
    expected = [np.linalg.norm(embs[i] - np.delete(embs, i, 0).mean(0)) for i in range(5)]
    assert np.allclose(recognizer.leave_one_out_distances(embs), expected)


def test_reconoce_repeticiones_nuevas_con_variaciones():
    rng = np.random.default_rng(7)
    protos = prototypes(rng)
    hits = 0
    for sign in KNOWN:
        for _ in range(10):
            d = recognizer.decide(features.embed(random_example(sign, rng), ASPECT), protos)
            hits += d.accepted is not None and d.accepted.gloss == sign
    assert hits >= 28  # de 30


def test_dice_no_conozco_ante_una_sena_no_ensenada():
    rng = np.random.default_rng(3)
    protos = prototypes(rng)
    for _ in range(10):
        d = recognizer.decide(features.embed(random_example("CIRCULO", rng), ASPECT), protos)
        assert d.accepted is None


def test_sin_prototipos_no_acepta_nada():
    d = recognizer.decide(np.zeros(features.EMBEDDING_DIM), [])
    assert d.accepted is None and d.candidates == []
