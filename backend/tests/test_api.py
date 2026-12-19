import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.synth import ASPECT, make_frames, random_example


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(tmp_path / "test.db")) as c:
        yield c


def sample(frames):
    return {"aspect": ASPECT, "frames": frames}


def test_flujo_ensenar_y_reconocer(client):
    rng = np.random.default_rng(5)
    r = client.post("/api/signs", json={"gloss": " dolor  cabeza ", "meaning": "dolor de cabeza"})
    assert r.status_code == 201
    sign = r.json()
    assert sign["gloss"] == "DOLOR-CABEZA" and sign["status"] == "pendiente"

    assert client.post("/api/signs", json={"gloss": "DOLOR-CABEZA", "meaning": "x"}).status_code == 409

    for i in range(3):
        r = client.post(f"/api/signs/{sign['id']}/examples", json=sample(random_example("ARRIBA", rng)) | {"signer": "yo"})
        assert r.status_code == 201
        assert (r.json()["sign"]["radius"] is None) == (i < 2)

    r = client.post("/api/recognize", json=sample(random_example("ARRIBA", rng)))
    assert r.json()["accepted"]["gloss"] == "DOLOR-CABEZA"

    r = client.post("/api/recognize", json=sample(random_example("CIRCULO", rng)))
    assert r.json()["accepted"] is None
    assert r.json()["message"] == "No conozco esta seña."

    first = client.get("/api/signs").json()[0]["examples"][0]["id"]
    assert client.delete(f"/api/examples/{first}").status_code == 204
    assert client.get("/api/signs").json()[0]["radius"] is None


def test_rechaza_grabacion_sin_manos(client):
    sign = client.post("/api/signs", json={"gloss": "SI", "meaning": "sí"}).json()
    r = client.post(f"/api/signs/{sign['id']}/examples", json=sample(make_frames("ARRIBA", with_hands=False)))
    assert r.status_code == 422
    assert "manos" in r.json()["detail"]
    assert client.get("/api/signs").json()[0]["examples"] == []


def test_reconocer_sin_senas(client):
    r = client.post("/api/recognize", json=sample(make_frames("ARRIBA")))
    assert r.status_code == 200 and r.json()["candidates"] == []
