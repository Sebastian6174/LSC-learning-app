# Señas Vivas: prototipo

Prototipo para enseñarle señas de LSC a un sistema por cámara, guardar su
representación y luego conversar con lo aprendido.

## Cómo correrlo

Dos terminales. Requiere Node 20+ y el `.venv` de Python con las dependencias:

```powershell
.venv\Scripts\python -m pip install -r backend\requirements.txt   # solo la primera vez
```

**Backend** (FastAPI + SQLite, puerto 8000):

```powershell
cd backend
..\.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

**Frontend** (React + MediaPipe, puerto 5173):

```powershell
cd frontend
npm install   # solo la primera vez
npm run dev   # abre http://localhost:5173
```

`npm run dev` ejecuta antes `npm run assets`, que copia el runtime WASM de MediaPipe
y descarga los modelos a `frontend/public/` (solo la primera vez, ~13 MB). Vite
redirige `/api` al backend.

La cámara solo funciona en `localhost` o por HTTPS.

**Pruebas y evaluación** (desde `backend/`):

```powershell
..\.venv\Scripts\python -m pytest -q              # pruebas con señas sintéticas
..\.venv\Scripts\python -m scripts.evaluate       # precisión con TUS grabaciones
```

Desde `frontend/` (Node 22.18+ ejecuta TypeScript sin compilar):

```powershell
npm test   # segmentación por pausas con escenas sintéticas
```

## Estructura

```
backend/
  app/features.py      grabación → vector (normalización, remuestreo)
  app/recognizer.py    prototipo, radio y decisión ("no conozco")
  app/db.py            SQLite: señas, ejemplos (puntos crudos) y prototipos
  app/main.py          API
  scripts/evaluate.py  dejar-uno-fuera y señas desconocidas
  tests/               pruebas con señas sintéticas (tests/synth.py)
  data/senas.db        la base (se crea sola)
frontend/
  src/landmarks/       MediaPipe → Frame, y el dibujo del esqueleto
  src/capture.ts       cuenta regresiva + grabación de cuadros
  src/segmenter.ts     segmentación por pausas (reposo o manos quietas)
  src/api.ts           cliente de la API
  src/components/      cámara, Enseñar, Reconocer
  tests/               pruebas del segmentador (node --test)
```

## Etapas

- [x] **0. Ver los puntos**: cámara, MediaPipe y esqueleto en tiempo real.
- [x] **1. Enseñar + base de datos**: grabar 5 veces una seña y guardarla (FastAPI + SQLite).
- [x] **2. Reconocer sin entrenar**: normalización, prototipo = promedio, distancia y radio.
- [x] **3. Segmentación**: detectar dónde empieza y termina cada seña por pausas.
- [ ] **4. Conversar**: glosas → LLM → frase en español → voz.
- [ ] **5. Codificador entrenado**: metaaprendizaje (prototypical networks).
- [ ] **6. Practicar**: retroalimentación por forma, posición y movimiento.
- [ ] **7. Comunidad**: validación con personas sordas y más personas grabando.

## Notas de diseño

- Se guardan **coordenadas, nunca video**.
- **Segmentación** (Reconocer → *Por pausas*): una seña empieza cuando una mano por
  encima de la línea de reposo se mueve, y termina cuando las manos bajan (200 ms) o
  se quedan quietas (450 ms). Todo se mide en anchos de hombros. Los umbrales están en
  `DEFAULT_OPTIONS` de `frontend/src/segmenter.ts`; la barra de velocidad del panel
  sirve para ajustarlos con la cámara real.
- `Frame.leftHand` / `rightHand` son las manos **reales** de la persona. La imagen
  solo se espeja al mostrarla (CSS), no en los datos.
