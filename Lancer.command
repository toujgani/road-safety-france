#!/bin/bash
# Compatible avec le Bash fourni par macOS.
set -euo pipefail
cd "$(dirname "$0")"
unset PYTHONHOME PYTHONPATH DATABASE_URL
export PYTHONNOUSERSITE=1
echo "Road Safety France · démarrage local"

for file in frontend/dist/index.html base_final_clean.sqlite base_finale.csv backend/main.py ml/artifacts/occurrence_model.joblib ml/artifacts/severity_model.joblib ml/artifacts/exposure_rates.joblib ml/artifacts/ml_metadata.json requirements.txt versions-python312.txt; do
  if [[ ! -s "$file" ]]; then
    echo "Fichier manquant ou vide : $file. Décompresse le ZIP en entier dans un nouveau dossier." >&2
    exit 1
  fi
done

env_dir=".venv-road-safety"
py="$env_dir/bin/python"
if [[ ! -x "$py" ]]; then
  python_bin=""
  for candidate in /opt/homebrew/bin/python3.12 /Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12 python3.12 python3; do
    if "$candidate" -c 'import sys; sys.exit(sys.version_info[:2] != (3,12))' 2>/dev/null; then
      python_bin="$candidate"
      break
    fi
  done
  if [[ -z "$python_bin" ]]; then
    echo "Python 3.12 est nécessaire. Avec Homebrew, lance brew install python@3.12"
    echo "Sans Homebrew, consulte GUIDE-MAC.txt. Relance ensuite bash Lancer.command"
    exit 1
  fi
  "$python_bin" -m venv "$env_dir"
fi

"$py" - <<'PY'
import sys, platform
if sys.version_info[:2] != (3, 12):
    sys.exit("Utilise Python 3.12. Consulte GUIDE-MAC.txt pour recréer l’environnement.")
if sys.platform == 'darwin':
    if platform.machine() != 'arm64':
        sys.exit("Ouvre Terminal sans Rosetta et utilise Python 3.12 pour Apple Silicon. Voir GUIDE-MAC.txt.")
    if int(platform.mac_ver()[0].split('.')[0]) < 12:
        sys.exit("Ces modèles nécessitent au minimum macOS 12 sur Apple Silicon.")
PY

# Éviter le réseau aux démarrages suivants tant que les dépendances restent identiques.
if ! cmp -s versions-python312.txt "$env_dir/versions-installees" || ! cmp -s requirements.txt "$env_dir/dependances-installees"; then
  echo "Installation des dépendances Python dans le dossier du projet. Laisse le Terminal ouvert."
  "$py" -m pip install --disable-pip-version-check --only-binary=:all: -r requirements.txt -c versions-python312.txt
  "$py" -m pip check
  cp versions-python312.txt "$env_dir/versions-installees"
  cp requirements.txt "$env_dir/dependances-installees"
fi
exec "$py" lancer_local.py
