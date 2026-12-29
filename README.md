# ROAD SAFETY FRANCE — Intelligent Accident Analytics Platform

Full-stack road accident analytics & predictive intelligence platform built directly on the existing workspace dataset `base_finale.csv` (BAAC 2024).

See [RAPPORT_TECHNIQUE_DATA_ML.md](RAPPORT_TECHNIQUE_DATA_ML.md) for the complete French technical report covering data cleaning, SQL optimization, and Machine Learning methodology.

## Mac Apple Silicon

Consulte [le guide de démarrage](GUIDE-MAC.txt). Avec Python 3.12, exécute `bash Lancer.command` depuis ce dossier. Le serveur ouvre le tableau de bord sur le Mac. La base SQLite et les modèles sont déjà prêts.

## Architecture

- **Data Preservation & ETL (`backend/etl.py`)**:
  - Preserves `base_finale.csv` untouched and backs it up to `data/raw/base_finale_backup.csv`.
  - Produces `base_final_clean.sqlite` (normalized relational schema + 23 analytical indexes) and `data/processed/base_final_clean.csv`.
- **Machine Learning (`backend/ml_pipeline.py`, `backend/ml_service.py`)**:
  - Exposure-based occurrence modeling across **939,888** `(dep_code, date, heure)` slots in 2024 + conditional severity modeling.
  - Out-of-time validation (Jan–Sep 2024 train vs Oct–Dec 2024 test) benchmarking Logistic Regression, Random Forest, and Gradient Boosting.
- **Unified Full-Stack Runtime (`backend/main.py` + `frontend/dist`)**:
  - Single FastAPI server serving both REST/WebSocket APIs (`/api/*`, `/ws/simulation`) and the built React SPA (`/`).

## Déploiement avec une seule image Docker

Le Dockerfile utilise deux étapes de construction, puis produit une seule image
contenant l'API FastAPI, le frontend compilé, les modèles ML et la base SQLite.
Un seul conteneur expose l'application sur le port `8000`.

```bash
docker build -t road-safety-france .
docker run --name road-safety-france -p 8000:8000 road-safety-france
```

Ouvrir `http://localhost:8000`. L'API est disponible sous `/api`.

Pour arrêter le conteneur : `docker stop road-safety-france`.

Ou avec Docker Compose (même image, un seul conteneur) :
```bash
docker compose up --build
```

Avec Docker Compose, le port publié est [8080](http://localhost:8080/).

### SnapDeploy

Configurer le service SnapDeploy avec la racine du dépôt comme contexte Docker :

- **Dockerfile** : `Dockerfile`
- **Port du conteneur** : `8000` (ou la valeur de la variable `PORT`)
- **Health check** : `/api/health`
- **Commande de démarrage** : laisser la commande définie dans le Dockerfile

L’image contient le frontend compilé, l’API FastAPI, les modèles ML, les données
de référence et la base SQLite. Le frontend et l’API sont servis par le même
processus et le même port. SnapDeploy peut définir `PORT`; sinon l’application
écoute sur `8000`.

## Running Locally

```bash
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```
Open `http://127.0.0.1:8000` (or run `cd frontend && npm run dev` for hot-reload development on port `5173`).

## Tests

```bash
python -m unittest discover -s tests -v
```
