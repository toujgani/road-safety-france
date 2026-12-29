# Partie modélisation — Notebook Google Colab

Ce notebook entraîne deux modèles à partir du CSV nettoyé `base_final_clean.csv` :

1. **Occurrence** : probabilité qu’au moins un accident survienne dans un département pendant une heure donnée.
2. **Gravité conditionnelle** : probabilité qu’un accident soit mortel ou entraîne une hospitalisation, sachant qu’il a eu lieu.

Le découpage temporel est chronologique : janvier à septembre pour l’entraînement et octobre à décembre pour le test. Ce choix évite de mélanger aléatoirement le passé et le futur. Le modèle d’occurrence utilise une grille d’exposition qui contient également les créneaux sans accident.

> Dans Google Colab, exécuter les cellules dans l’ordre. Lorsqu’une fenêtre de téléversement s’ouvre, sélectionner `data/processed/base_final_clean.csv` (ou le CSV nettoyé disponible). Le notebook télécharge les résultats et les modèles entraînés à la fin.

## Cellule 1 — Installer les bibliothèques et importer les outils

```python
!pip -q install pandas numpy scikit-learn joblib

from pathlib import Path
import json
import numpy as np
import pandas as pd
import joblib

from google.colab import files
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier, HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    roc_auc_score,
    average_precision_score,
    brier_score_loss,
    log_loss,
    classification_report,
    confusion_matrix,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

RANDOM_STATE = 42
DOSSIER_SORTIE = Path("resultats_modelisation")
DOSSIER_SORTIE.mkdir(exist_ok=True)

print("Bibliothèques prêtes.")
```

## Cellule 2 — Téléverser et lire le CSV nettoyé

```python
televersement = files.upload()
if not televersement:
    raise RuntimeError("Aucun fichier n'a été téléversé.")

FICHIER_DONNEES = Path(next(iter(televersement)))
df = pd.read_csv(FICHIER_DONNEES, low_memory=False)

# Harmoniser les noms pour les besoins de ce notebook.
renommage = {
    "Num_Acc": "num_acc",
    "dep": "dep_code",
    "int": "int_type",
}
df = df.rename(columns={ancien: nouveau for ancien, nouveau in renommage.items()
                        if ancien in df.columns})

colonnes_requises = [
    "num_acc", "date", "mois", "jour_semaine", "heure", "dep_code",
    "lum", "atm", "catr", "agg", "int_type", "vma", "grav"
]
manquantes = [col for col in colonnes_requises if col not in df.columns]
if manquantes:
    raise ValueError("Colonnes absentes : " + ", ".join(manquantes))

# Convertir les variables numériques sans faire échouer tout le notebook.
colonnes_num = [
    "num_acc", "mois", "jour_semaine", "heure", "lum", "atm", "catr",
    "agg", "int_type", "vma", "grav"
]
for col in colonnes_num:
    df[col] = pd.to_numeric(df[col], errors="coerce")

df["date"] = pd.to_datetime(df["date"], errors="coerce")
df["dep_code"] = df["dep_code"].astype("string").str.strip().str.upper()
df = df.dropna(subset=["date", "dep_code", "heure", "num_acc"]).copy()
df["mois"] = df["date"].dt.month
df["jour_semaine"] = df["date"].dt.dayofweek
df["heure"] = df["heure"].astype(int)

print("Dimensions :", df.shape)
print("Dates :", df["date"].min(), "à", df["date"].max())
print("Départements :", df["dep_code"].nunique())
display(df.head())
```

## Cellule 3 — Créer la grille d’exposition pour le modèle d’occurrence

Chaque ligne de la grille correspond à un couple département, date et heure. La cible vaut `1` si au moins un accident est observé dans ce créneau et `0` sinon.

```python
def construire_grille_exposition(accidents):
    dates = pd.date_range(accidents["date"].min().normalize(),
                          accidents["date"].max().normalize(), freq="D")
    departements = sorted(accidents["dep_code"].dropna().unique().tolist())
    heures = range(24)

    index = pd.MultiIndex.from_product(
        [departements, dates, heures],
        names=["dep_code", "date", "heure"]
    )
    grille = index.to_frame(index=False)

    observations = (
        accidents.groupby(["dep_code", accidents["date"].dt.normalize(), "heure"])
        .agg(accident_count=("num_acc", "nunique"))
        .reset_index()
        .rename(columns={"date": "date"})
    )
    observations["date"] = pd.to_datetime(observations["date"])
    grille = grille.merge(observations, on=["dep_code", "date", "heure"], how="left")
    grille["accident_count"] = grille["accident_count"].fillna(0).astype(int)
    grille["y_occurred"] = (grille["accident_count"] > 0).astype(int)

    grille["mois"] = grille["date"].dt.month
    grille["jour_semaine"] = grille["date"].dt.dayofweek
    grille["heure_sin"] = np.sin(2 * np.pi * grille["heure"] / 24)
    grille["heure_cos"] = np.cos(2 * np.pi * grille["heure"] / 24)
    grille["mois_sin"] = np.sin(2 * np.pi * grille["mois"] / 12)
    grille["mois_cos"] = np.cos(2 * np.pi * grille["mois"] / 12)
    grille["is_weekend"] = (grille["jour_semaine"] >= 5).astype(int)
    grille["is_rush_hour"] = grille["heure"].isin([7, 8, 9, 16, 17, 18, 19]).astype(int)
    grille["is_night"] = grille["heure"].isin([22, 23, 0, 1, 2, 3, 4, 5]).astype(int)
    return grille

grille = construire_grille_exposition(df)
print(f"Nombre de créneaux : {len(grille):,}")
print("Créneaux avec accident :", int(grille["y_occurred"].sum()))
print("Créneaux sans accident :", int((grille["y_occurred"] == 0).sum()))
print("Part des créneaux positifs :", round(100 * grille["y_occurred"].mean(), 3), "%")
```

## Cellule 4 — Découpage chronologique train/test

```python
grille["mois"] = grille["date"].dt.month
masque_train_occ = grille["mois"] <= 9
masque_test_occ = grille["mois"] >= 10

train_occ = grille.loc[masque_train_occ].copy()
test_occ = grille.loc[masque_test_occ].copy()

if train_occ.empty or test_occ.empty:
    raise ValueError(
        "Le découpage Janvier–Septembre / Octobre–Décembre exige une année complète. "
        "Adaptez les seuils mois selon la période disponible."
    )

print("Période train :", train_occ["date"].min().date(), "→", train_occ["date"].max().date())
print("Période test  :", test_occ["date"].min().date(), "→", test_occ["date"].max().date())
print("Taille train/test :", len(train_occ), "/", len(test_occ))
```

## Cellule 5 — Calculer les taux historiques sans fuite de données

Les taux par département, heure et jour de semaine sont calculés uniquement sur les données d’entraînement. Les taux par sous-groupe sont lissés vers le taux départemental pour éviter des estimations extrêmes dans les petits groupes.

```python
def calculer_taux_entraînement(train, lissage=20.0):
    taux_global = float(train["y_occurred"].mean())
    taux_dep = train.groupby("dep_code")["y_occurred"].mean().to_dict()

    dep_heure = (
        train.groupby(["dep_code", "heure"])["y_occurred"]
        .agg(["sum", "count"]).reset_index()
    )
    dep_heure["taux_lisse"] = (
        dep_heure["sum"] + lissage * dep_heure["dep_code"].map(taux_dep)
    ) / (dep_heure["count"] + lissage)
    taux_dep_heure = {
        (r.dep_code, int(r.heure)): float(r.taux_lisse)
        for r in dep_heure.itertuples()
    }

    dep_jour = (
        train.groupby(["dep_code", "jour_semaine"])["y_occurred"]
        .agg(["sum", "count"]).reset_index()
    )
    dep_jour["taux_lisse"] = (
        dep_jour["sum"] + lissage * dep_jour["dep_code"].map(taux_dep)
    ) / (dep_jour["count"] + lissage)
    taux_dep_jour = {
        (r.dep_code, int(r.jour_semaine)): float(r.taux_lisse)
        for r in dep_jour.itertuples()
    }
    return {
        "global": taux_global,
        "dep": {k: float(v) for k, v in taux_dep.items()},
        "dep_heure": taux_dep_heure,
        "dep_jour": taux_dep_jour,
        "lissage": lissage,
    }

def ajouter_taux_historiques(data, taux):
    resultat = data.copy()
    global_rate = taux["global"]
    resultat["dep_base_rate"] = resultat["dep_code"].map(taux["dep"]).fillna(global_rate)
    resultat["dep_hour_rate"] = [
        taux["dep_heure"].get((dep, int(h)), taux["dep"].get(dep, global_rate))
        for dep, h in zip(resultat["dep_code"], resultat["heure"])
    ]
    resultat["dep_weekday_rate"] = [
        taux["dep_jour"].get((dep, int(j)), taux["dep"].get(dep, global_rate))
        for dep, j in zip(resultat["dep_code"], resultat["jour_semaine"])
    ]
    return resultat

taux_train = calculer_taux_entraînement(train_occ)
train_occ = ajouter_taux_historiques(train_occ, taux_train)
test_occ = ajouter_taux_historiques(test_occ, taux_train)

print("Taux global train :", round(taux_train["global"], 5))
```

## Cellule 6 — Entraîner et comparer les modèles d’occurrence

```python
features_occ = [
    "heure", "jour_semaine", "mois",
    "heure_sin", "heure_cos", "mois_sin", "mois_cos",
    "is_weekend", "is_rush_hour", "is_night",
    "dep_base_rate", "dep_hour_rate", "dep_weekday_rate",
]
X_train_occ = train_occ[features_occ]
y_train_occ = train_occ["y_occurred"].astype(int)
X_test_occ = test_occ[features_occ]
y_test_occ = test_occ["y_occurred"].astype(int)

modeles_occ = {
    "Régression logistique": Pipeline([
        ("scaler", StandardScaler()),
        ("modele", LogisticRegression(max_iter=500, C=1.0, random_state=RANDOM_STATE)),
    ]),
    "Random Forest": RandomForestClassifier(
        n_estimators=80, max_depth=10, min_samples_leaf=40,
        n_jobs=-1, random_state=RANDOM_STATE
    ),
    "Gradient Boosting": HistGradientBoostingClassifier(
        max_iter=150, max_depth=6, learning_rate=0.06,
        min_samples_leaf=50, random_state=RANDOM_STATE
    ),
}

def mesurer_classifieur(nom, y_vrai, probabilites):
    probabilites = np.clip(probabilites, 1e-6, 1 - 1e-6)
    return {
        "modèle": nom,
        "ROC_AUC": roc_auc_score(y_vrai, probabilites),
        "PR_AUC": average_precision_score(y_vrai, probabilites),
        "Brier": brier_score_loss(y_vrai, probabilites),
        "Log_loss": log_loss(y_vrai, probabilites),
    }

modeles_occ_entraînés = {}
résultats_occ = []
for nom, modèle in modeles_occ.items():
    print("Entraînement :", nom)
    modèle.fit(X_train_occ, y_train_occ)
    proba = modèle.predict_proba(X_test_occ)[:, 1]
    résultats_occ.append(mesurer_classifieur(nom, y_test_occ, proba))
    modeles_occ_entraînés[nom] = modèle

table_occ = pd.DataFrame(résultats_occ).sort_values(
    ["ROC_AUC", "Brier"], ascending=[False, True]
).reset_index(drop=True)
display(table_occ.round(4))

meilleur_nom_occ = table_occ.loc[0, "modèle"]
meilleur_occ = modeles_occ_entraînés[meilleur_nom_occ]
print("Modèle occurrence sélectionné :", meilleur_nom_occ)
```

## Cellule 7 — Entraîner et comparer les modèles de gravité

La cible vaut `1` si la gravité BAAC est `2` (tué) ou `3` (hospitalisé), et `0` autrement. Elle est construite au niveau accident à partir de la gravité maximale des usagers.

```python
# Convertir les codes de gravité en numérique, puis calculer la gravité
# maximale par accident. Le code BAAC 2 est tué, 3 hospitalisé.
if "max_grav" in df.columns:
    df["max_grav"] = pd.to_numeric(df["max_grav"], errors="coerce")
    accidents = df.drop_duplicates(subset=["num_acc"]).copy()
else:
    gravite = pd.to_numeric(df["grav"], errors="coerce")
    accidents = df.assign(_gravite=gravite).groupby("num_acc", as_index=False).agg(
        date=("date", "first"),
        mois=("mois", "first"),
        jour_semaine=("jour_semaine", "first"),
        heure=("heure", "first"),
        dep_code=("dep_code", "first"),
        lum=("lum", "first"),
        atm=("atm", "first"),
        catr=("catr", "first"),
        agg=("agg", "first"),
        int_type=("int_type", "first"),
        vma=("vma", "first"),
        max_grav=("_gravite", "min"),
    )

accidents["mois"] = pd.to_numeric(accidents["mois"], errors="coerce")
accidents["y_severe"] = accidents["max_grav"].isin([2, 3]).astype(int)
train_sev = accidents.loc[accidents["mois"] <= 9].copy()
test_sev = accidents.loc[accidents["mois"] >= 10].copy()

features_num_sev = ["heure", "jour_semaine", "mois", "vma"]
features_cat_sev = ["dep_code", "lum", "atm", "catr", "agg", "int_type"]
features_sev = features_num_sev + features_cat_sev

for col in features_num_sev:
    train_sev[col] = pd.to_numeric(train_sev[col], errors="coerce")
    test_sev[col] = pd.to_numeric(test_sev[col], errors="coerce")
for col in features_cat_sev:
    train_sev[col] = train_sev[col].astype("string").fillna("Inconnu")
    test_sev[col] = test_sev[col].astype("string").fillna("Inconnu")

preprocesseur_sev = ColumnTransformer([
    ("numerique", Pipeline([
        ("imputation", SimpleImputer(strategy="median")),
        ("standardisation", StandardScaler()),
    ]), features_num_sev),
    ("categoriel", Pipeline([
        ("imputation", SimpleImputer(strategy="most_frequent")),
        ("encodage", OneHotEncoder(handle_unknown="ignore")),
    ]), features_cat_sev),
])

modeles_sev = {
    "Régression logistique": Pipeline([
        ("pretraitement", preprocesseur_sev),
        ("modele", LogisticRegression(max_iter=500, C=0.5, random_state=RANDOM_STATE)),
    ]),
    "Random Forest": Pipeline([
        ("pretraitement", preprocesseur_sev),
        ("modele", RandomForestClassifier(
            n_estimators=120, max_depth=12, min_samples_leaf=15,
            n_jobs=-1, random_state=RANDOM_STATE
        )),
    ]),
    "Gradient Boosting": Pipeline([
        ("pretraitement", preprocesseur_sev),
        ("modele", HistGradientBoostingClassifier(
            max_iter=150, max_depth=6, learning_rate=0.06,
            min_samples_leaf=30, random_state=RANDOM_STATE
        )),
    ]),
}

X_train_sev = train_sev[features_sev]
y_train_sev = train_sev["y_severe"]
X_test_sev = test_sev[features_sev]
y_test_sev = test_sev["y_severe"]

modeles_sev_entraînés = {}
résultats_sev = []
for nom, modèle in modeles_sev.items():
    print("Entraînement gravité :", nom)
    modèle.fit(X_train_sev, y_train_sev)
    proba = modèle.predict_proba(X_test_sev)[:, 1]
    résultats_sev.append(mesurer_classifieur(nom, y_test_sev, proba))
    modeles_sev_entraînés[nom] = modèle

table_sev = pd.DataFrame(résultats_sev).sort_values(
    ["ROC_AUC", "Brier"], ascending=[False, True]
).reset_index(drop=True)
display(table_sev.round(4))

meilleur_nom_sev = table_sev.loc[0, "modèle"]
meilleur_sev = modeles_sev_entraînés[meilleur_nom_sev]
print("Modèle gravité sélectionné :", meilleur_nom_sev)
```

## Cellule 8 — Rapports de classification sur les données test

Le seuil de 0,5 sert ici à produire une matrice de confusion illustrative. Les métriques probabilistes ROC-AUC, PR-AUC, Brier et Log-Loss restent les critères de comparaison principaux.

```python
proba_occ_test = meilleur_occ.predict_proba(X_test_occ)[:, 1]
classe_occ_test = (proba_occ_test >= 0.5).astype(int)
print("Occurrence — matrice de confusion")
print(confusion_matrix(y_test_occ, classe_occ_test))
print(classification_report(y_test_occ, classe_occ_test, zero_division=0))

proba_sev_test = meilleur_sev.predict_proba(X_test_sev)[:, 1]
classe_sev_test = (proba_sev_test >= 0.5).astype(int)
print("Gravité — matrice de confusion")
print(confusion_matrix(y_test_sev, classe_sev_test))
print(classification_report(y_test_sev, classe_sev_test, zero_division=0))
```

## Cellule 9 — Importance des variables par permutation

```python
# Échantillonner le test occurrence pour accélérer le calcul sur la grande grille.
rng = np.random.RandomState(RANDOM_STATE)
taille_echantillon = min(30000, len(X_test_occ))
indices = rng.choice(len(X_test_occ), size=taille_echantillon, replace=False)

importance_occ = permutation_importance(
    meilleur_occ,
    X_test_occ.iloc[indices],
    y_test_occ.iloc[indices],
    n_repeats=5,
    random_state=RANDOM_STATE,
    scoring="roc_auc",
    n_jobs=-1,
)
table_importance_occ = pd.DataFrame({
    "variable": features_occ,
    "importance_moyenne": importance_occ.importances_mean,
    "ecart_type": importance_occ.importances_std,
}).sort_values("importance_moyenne", ascending=False)

importance_sev = permutation_importance(
    meilleur_sev,
    X_test_sev,
    y_test_sev,
    n_repeats=5,
    random_state=RANDOM_STATE,
    scoring="roc_auc",
    n_jobs=-1,
)
table_importance_sev = pd.DataFrame({
    "variable": features_sev,
    "importance_moyenne": importance_sev.importances_mean,
    "ecart_type": importance_sev.importances_std,
}).sort_values("importance_moyenne", ascending=False)

print("Importance — occurrence")
display(table_importance_occ.head(15).round(5))
print("Importance — gravité")
display(table_importance_sev.head(15).round(5))
```

## Cellule 10 — Réentraîner les modèles finaux et exporter

Après l’évaluation hors-échantillon, les modèles sélectionnés sont réentraînés sur toutes les données disponibles. Les scores à rapporter restent ceux calculés sur la période test avant ce réentraînement.

```python
# Recalculer les taux occurrence sur la totalité de la période disponible.
taux_complets = calculer_taux_entraînement(grille)
grille_complete = ajouter_taux_historiques(grille, taux_complets)
meilleur_occ.fit(grille_complete[features_occ], grille_complete["y_occurred"])

# Réentraîner le modèle de gravité sélectionné sur tous les accidents.
accidents_complets = accidents.copy()
for col in features_num_sev:
    accidents_complets[col] = pd.to_numeric(accidents_complets[col], errors="coerce")
for col in features_cat_sev:
    accidents_complets[col] = accidents_complets[col].astype("string").fillna("Inconnu")
meilleur_sev.fit(accidents_complets[features_sev], accidents_complets["y_severe"])

joblib.dump(meilleur_occ, DOSSIER_SORTIE / "modele_occurrence.joblib")
joblib.dump(meilleur_sev, DOSSIER_SORTIE / "modele_gravite.joblib")
joblib.dump(taux_complets, DOSSIER_SORTIE / "taux_historiques_occurrence.joblib")

metadonnees = {
    "fichier_source": FICHIER_DONNEES.name,
    "periode_donnees": {
        "debut": str(df["date"].min().date()),
        "fin": str(df["date"].max().date()),
    },
    "validation": "Découpage chronologique : mois 1–9 entraînement, mois 10–12 test",
    "occurrence": {
        "cible": "au moins un accident dans le créneau département-date-heure",
        "modele_selectionne": meilleur_nom_occ,
        "variables": features_occ,
        "metriques_test": table_occ.to_dict(orient="records"),
    },
    "gravite": {
        "cible": "gravité maximale 2 (tué) ou 3 (hospitalisé), conditionnellement à un accident",
        "modele_selectionne": meilleur_nom_sev,
        "variables": features_sev,
        "metriques_test": table_sev.to_dict(orient="records"),
    },
    "nombre_creneaux_exposition": int(len(grille)),
    "nombre_creneaux_positifs": int(grille["y_occurred"].sum()),
}

with open(DOSSIER_SORTIE / "metadonnees_modelisation.json", "w", encoding="utf-8") as fichier:
    json.dump(metadonnees, fichier, ensure_ascii=False, indent=2)

table_occ.to_csv(DOSSIER_SORTIE / "comparaison_modeles_occurrence.csv", index=False)
table_sev.to_csv(DOSSIER_SORTIE / "comparaison_modeles_gravite.csv", index=False)
table_importance_occ.to_csv(DOSSIER_SORTIE / "importance_variables_occurrence.csv", index=False)
table_importance_sev.to_csv(DOSSIER_SORTIE / "importance_variables_gravite.csv", index=False)

print("Fichiers enregistrés dans :", DOSSIER_SORTIE.resolve())
```

## Cellule 11 — Télécharger les artefacts

```python
import shutil

archive = shutil.make_archive(
    str(DOSSIER_SORTIE),
    "zip",
    root_dir=DOSSIER_SORTIE
)
files.download(archive)
```

## Interprétation des résultats

- **ROC-AUC** mesure la capacité à classer les exemples positifs au-dessus des négatifs. Une valeur plus élevée est préférable.
- **PR-AUC** est utile lorsque les créneaux avec accident sont rares ; elle mesure le compromis entre précision et rappel.
- **Brier score** et **Log-Loss** évaluent la qualité des probabilités prédites ; des valeurs plus faibles sont préférables.
- Les deux cibles ne répondent pas à la même question : l’occurrence estime un risque par créneau, tandis que la gravité estime une gravité parmi les accidents observés.
- Les résultats dépendent des données et de leur période. Les scores produits par l’exécution du notebook doivent être repris dans le rapport final plutôt que supposés à l’avance.

