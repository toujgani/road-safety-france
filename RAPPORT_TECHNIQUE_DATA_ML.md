# Rapport Technique Complet — Ingénierie des Données, Optimisation SQL & Machine Learning

**Projet :** ROAD SAFETY FRANCE — Plateforme d'Analyse et de Prédiction des Accidents de la Route  
**Base source originale (préservée intacte) :** `base_finale.csv`  
**Base nettoyée et optimisée :** `base_final_clean.sqlite` et `data/processed/base_final_clean.csv`  
**Périmètre temporel :** Année 2024 complète (`2024-01-01` au `2024-12-31`, soit 366 jours et les 24 heures `00:00`–`23:00`)

---

## 1. Découverte et Audit Initial de la Base (`base_finale.csv`)

Avant toute modification, une inspection exhaustive de `base_finale.csv` (27 937 506 octets, encodage UTF-8, séparateur `,`) a permis d'établir sa structure réelle :

- **Granularité d'origine :** Table dénormalisée au niveau **usager** (`125 187` lignes × `60` colonnes), issue de la fusion des 4 tables BAAC 2024 (Usagers, Véhicules, Caractéristiques, Lieux) + 5 colonnes dérivées (`nb_voies_lieux`, `heure`, `date`, `jour_semaine`, `age`).
- **Entités uniques contenues :**
  - **54 402** accidents distincts (`Num_Acc`)
  - **92 654** véhicules distincts (`id_vehicule`)
  - **125 187** usagers distincts (`id_usager`)
  - **107** départements/collectivités (`01`–`95`, `2A`, `2B`, `971`–`978`, `986`–`988`)
  - **11 285** codes communes INSEE (`com`)
- **Anomalies détectées lors de l'audit :**
  1. **Espaces insécables UTF-8 (`\xa0`)** utilisés comme séparateurs de milliers dans `id_usager` (125 187 lignes), `id_vehicule` (125 187 lignes), `pr` (108 lignes) et `pr1` (1 174 lignes).
  2. **Séparateurs décimaux français (`,`)** au lieu de points (`.`) dans `lartpc` (21 valeurs) et `larrout` (14 032 valeurs), empêchant le typage numérique direct.
  3. **Jeton d'erreur Excel `#VALEURMULTI`** dans la colonne `nbv` (112 lignes).
  4. **Vitesses maximales autorisées (`vma`) aberrantes** sur 106 lignes (`< 5` km/h ou `> 130` km/h, ex. `300`, `500`, `700`, `800`, `900`, `1`–`4`).
  5. **Valeurs `age` manquantes pour les centenaires (6 lignes)** où `an_nais` était bien renseigné (`1914`–`1923`).
  6. **Anomalies GPS sur 12 accidents** par rapport aux contours géographiques officiels des départements :
     - **7 accidents** avec inversion `lat` / `long` (3 en Haute-Corse `2B` et 4 à Mayotte `976`).
     - **2 accidents** à Mayotte (`976`) avec inversion `lat` / `long` **et** omission du signe négatif sur la latitude (`-12.75862`, `-12.78223`).
     - **3 accidents** en Haute-Corse (`2B`) avec une coordonnée hors bornes impossible à corriger sans inventer (`202400022515`, `202400025734`, `202400032733`).
  7. **Absence de libellés géographiques** : la base ne contenait que les codes `dep` et `com` (sans noms de communes ni de départements).

---

## 2. Préservation et Nettoyage des Données (`backend/etl.py`)

### 2.1 Règles de préservation strictes
- Le fichier original `base_finale.csv` n'a **jamais été modifié ni supprimé** ; une copie identique bit-à-bit (vérifiée par SHA-256) a été archivée dans `data/raw/base_finale_backup.csv`.
- Aucune donnée manquante n'a été remplacée arbitrairement par zéro ou inventée.

### 2.2 Opérations de nettoyage documentées

| Opération de nettoyage | Lignes / Valeurs traitées | Règle appliquée |
|---|---:|---|
| Vérification des doublons exacts et clés primaires | 0 | 0 doublon exact sur les 60 colonnes, 0 doublon `id_usager`. |
| Suppression des espaces insécables (`\xa0`) | 251 656 | Nettoyage sur `id_usager` (125 187), `id_vehicule` (125 187), `pr` (108), `pr1` (1 174) et conversion typée `Int64`. |
| Normalisation des décimales françaises (`,`) | 14 053 | Conversion `,` → `.` et typage `float64` pour `lartpc` (21) et `larrout` (14 032). |
| Nettoyage de `nbv` (`#VALEURMULTI`) | 112 | Remplacement de `#VALEURMULTI` par `NULL` (`Int64` nullable) sans inventer le nombre de voies. |
| Filtrage des bornes `vma` (`[5..130]` km/h) | 106 | Mise à `NULL` des valeurs impossibles (`< 5` ou `> 130` km/h). |
| Recalcul de `age` depuis `an - an_nais` | 6 | Récupération exacte pour 6 usagers nés entre 1914 et 1923 (`0–115` ans). |
| Validation & réparation GPS par GeoJSON départemental | 29 lignes usagers (12 accidents) | Réparation de **9 accidents** (24 lignes usagers) dont `lat`/`long` étaient inversés ou mal signés ; mise à `NULL` + drapeau `coord_valid = 0` sur **3 accidents** (5 lignes usagers) irrécupérables tout en conservant ces accidents pour les analyses statistiques. |
| Enrichissement officiel INSEE / GeoAPI | 107 dép. / 11 264 com. | Jointure avec les référentiels officiels `geo.api.gouv.fr` (107 départements et 11 264 / 11 285 communes + arrondissements Paris/Lyon/Marseille ; les 21 codes fusionnés reçoivent le libellé transparent `Commune <code>`). |

### 2.3 Indicateurs finaux de qualité des données
- **Taux de rétention des enregistrements :** `100.0%` (`125 187` / `125 187` enregistrements conservés, `0` rejeté dans `data/rejected/rejected_records.csv`).
- **Complétude des colonnes analytiques critiques :** `99.9999%`.
- **Complétude globale des cellules (toutes colonnes y compris optionnelles BAAC) :** `87.1%`.
- **Validité géographique des accidents :** `99.9945%` (`54 399` / `54 402` accidents géolocalisés avec précision dans leur département).
- **Intégrité référentielle :** `100.0%`.

---


### 2.4 Code complet de prétraitement — notebook Google Colab (partie 05)

Les cellules suivantes forment un pipeline autonome à copier dans Google Colab, dans l’ordre. Téléversez `base_finale.csv` dans la session Colab avant l’exécution, ou changez `FICHIER_SOURCE`. Le code conserve la source, produit un CSV nettoyé, un fichier des lignes rejetées et un rapport JSON. Pour les libellés administratifs et les limites géographiques, il tente de charger les référentiels officiels français ; si le réseau n’est pas disponible, le traitement continue avec les codes et les contrôles de coordonnées généraux.

#### Cellule 1 — Installation et imports

```python
!pip -q install pandas numpy requests

from pathlib import Path
import json
import shutil
import numpy as np
import pandas as pd
import requests

from IPython.display import display

# Dans Colab, téléverser base_finale.csv dans le panneau Fichiers,
# ou choisir le fichier avec la fenêtre de téléversement.
try:
    from google.colab import files
    televersement = files.upload()
    FICHIER_SOURCE = Path(next(iter(televersement)))
except ImportError:
    # Pour une exécution hors Colab, placer le CSV dans le dossier courant.
    FICHIER_SOURCE = Path("base_finale.csv")

DOSSIER_SORTIE = Path("resultats_nettoyage")
DOSSIER_SORTIE.mkdir(parents=True, exist_ok=True)
FICHIER_NETTOYE = DOSSIER_SORTIE / "base_final_clean.csv"
FICHIER_REJETS = DOSSIER_SORTIE / "lignes_rejetees.csv"
FICHIER_RAPPORT = DOSSIER_SORTIE / "rapport_qualite.json"
FICHIER_SAUVEGARDE = DOSSIER_SORTIE / "base_finale_originale.csv"

if not FICHIER_SOURCE.exists():
    raise FileNotFoundError(f"Fichier source introuvable : {FICHIER_SOURCE}")

print("Fichier source :", FICHIER_SOURCE.resolve())
print("Dossier de sortie :", DOSSIER_SORTIE.resolve())
```

#### Cellule 2 — Chargement et audit initial

```python
# dtype=str évite de perdre les zéros initiaux des codes administratifs
# et empêche pandas d'interpréter les identifiants comme des nombres flottants.
df_raw = pd.read_csv(
    FICHIER_SOURCE,
    dtype="string",
    encoding="utf-8-sig",
    low_memory=False
)

# Contrôler les champs indispensables attendus par la suite du notebook.
colonnes_requises = [
    "Num_Acc", "id_vehicule", "id_usager", "dep", "com",
    "date", "jour", "mois", "an", "hrmn", "heure",
    "lat", "long", "vma", "nbv", "lartpc", "larrout",
    "an_nais", "age"
]
colonnes_absentes = [col for col in colonnes_requises if col not in df_raw.columns]
if colonnes_absentes:
    raise ValueError("Colonnes manquantes dans le CSV : " + ", ".join(colonnes_absentes))

# Sauvegarde du fichier d'entrée dans le dossier de sortie.
# Le fichier source d'origine n'est jamais modifié.
if FICHIER_SOURCE.resolve() != FICHIER_SAUVEGARDE.resolve():
    shutil.copy2(FICHIER_SOURCE, FICHIER_SAUVEGARDE)

nb_lignes_initial = len(df_raw)
nb_colonnes_initial = len(df_raw.columns)
doublons_exacts_initial = int(df_raw.duplicated().sum())
manquants_initial = df_raw.isna().sum().astype(int).to_dict()
cellules_manquantes_initial = int(df_raw.isna().sum().sum())

print(f"Dimensions initiales : {nb_lignes_initial:,} lignes × {nb_colonnes_initial} colonnes")
print(f"Doublons exacts : {doublons_exacts_initial:,}")
print(f"Cellules manquantes : {cellules_manquantes_initial:,}")
display(df_raw.head())
```

#### Cellule 3 — 5.1 Suppression des doublons exacts

```python
df = df_raw.copy()
df = df.drop_duplicates(keep="first").copy()
doublons_exacts_supprimes = nb_lignes_initial - len(df)

print(f"Doublons exacts supprimés : {doublons_exacts_supprimes:,}")
print(f"Lignes restantes : {len(df):,}")
```

#### Cellule 4 — 5.2 Gestion des valeurs manquantes

```python
# Uniformiser les chaînes vides et les jetons textuels courants représentant
# une donnée absente. Aucun remplacement par zéro n'est effectué.
jetons_manquants = ["", " ", "NA", "N/A", "NULL", "null", "None", "nan"]
for colonne in df.columns:
    df[colonne] = df[colonne].replace(jetons_manquants, pd.NA)

manquants_avant_traitement = df.isna().sum().astype(int)

# L'erreur Excel #VALEURMULTI ne correspond pas à un nombre de voies connu.
nbv_erreurs = int(df["nbv"].eq("#VALEURMULTI").sum())
df["nbv"] = df["nbv"].replace("#VALEURMULTI", pd.NA)

# Recalculer l'âge uniquement quand il manque et que l'année de naissance
# permet d'obtenir un âge plausible (0 à 115 ans).
annee = pd.to_numeric(df["an"], errors="coerce")
annee_naissance = pd.to_numeric(df["an_nais"], errors="coerce")
age_existant = pd.to_numeric(df["age"], errors="coerce")
age_calcule = annee - annee_naissance

age_a_reconstituer = (
    age_existant.isna()
    & annee_naissance.notna()
    & age_calcule.between(0, 115)
)
ages_reconstitues = int(age_a_reconstituer.sum())
df.loc[age_a_reconstituer, "age"] = age_calcule.loc[age_a_reconstituer].astype("Int64").astype("string")

manquants_apres_traitement = df.isna().sum().astype(int)
print(f"Jetons #VALEURMULTI convertis en valeur manquante : {nbv_erreurs}")
print(f"Âges recalculés depuis l'année de naissance : {ages_reconstitues}")

resume_manquants = pd.DataFrame({
    "manquants_avant": manquants_avant_traitement,
    "manquants_apres": manquants_apres_traitement,
})
resume_manquants["pourcentage_apres"] = (
    100 * resume_manquants["manquants_apres"] / max(len(df), 1)
).round(2)
display(resume_manquants.sort_values("manquants_apres", ascending=False).head(20))
```

#### Cellule 5 — 5.3 Correction des types de données

```python
def convertir_numerique(serie):
    """Convertit une colonne numérique, y compris les décimales à virgule."""
    texte = serie.astype("string").str.strip()
    texte = texte.str.replace("\\xa0", "", regex=False)
    texte = texte.str.replace(",", ".", regex=False)
    return pd.to_numeric(texte, errors="coerce")

# Nettoyer les identifiants : retirer les espaces de groupement,
# convertir en entier nullable et préserver les valeurs manquantes.
for colonne in ["Num_Acc", "id_vehicule", "id_usager"]:
    texte = (df[colonne].astype("string")
             .str.replace("\\xa0", "", regex=False)
             .str.replace(" ", "", regex=False)
             .str.strip())
    valeur = pd.to_numeric(texte, errors="coerce")
    df[colonne] = valeur.astype("Int64").astype("string")

# Colonnes entières de dates, catégories et mesures comptées.
colonnes_entieres = [
    "jour", "mois", "an", "heure", "jour_semaine", "grav", "catu",
    "sexe", "place", "catv", "lum", "agg", "int", "atm", "col",
    "catr", "circ", "nbv", "vma", "an_nais", "age"
]
for colonne in colonnes_entieres:
    if colonne in df.columns:
        df[colonne] = convertir_numerique(df[colonne]).astype("Int64")

# Colonnes continues et coordonnées en float.
colonnes_flottantes = ["lat", "long", "lartpc", "larrout"]
for colonne in colonnes_flottantes:
    if colonne in df.columns:
        df[colonne] = convertir_numerique(df[colonne]).astype("float64")

print("Types après conversion :")
display(df.dtypes.astype(str).to_frame("type").head(30))
```

#### Cellule 6 — 5.4 Normalisation des noms de villes et départements

```python
# Normaliser les codes avant toute jointure au référentiel.
df["dep"] = df["dep"].astype("string").str.strip().str.upper()
df["dep"] = df["dep"].apply(
    lambda x: x.zfill(2) if pd.notna(x) and x.isdigit() and len(x) == 1 else x
)
df["com"] = df["com"].astype("string").str.strip().str.upper().str.zfill(5)

# Référentiels officiels Geo API. En cas d'échec réseau, créer des libellés
# de secours à partir des codes et poursuivre le nettoyage.
departements_ref = {}
communes_ref = {}
try:
    url_deps = "https://geo.api.gouv.fr/departements?fields=code,nom&format=json&geometry=contour"
    reponse = requests.get(url_deps, timeout=30)
    reponse.raise_for_status()
    for item in reponse.json():
        departements_ref[str(item["code"]).upper()] = item["nom"]

    url_coms = "https://geo.api.gouv.fr/communes?fields=code,nom,codeDepartement&format=json&geometry=centre"
    reponse = requests.get(url_coms, timeout=60)
    reponse.raise_for_status()
    for item in reponse.json():
        communes_ref[str(item["code"]).zfill(5)] = item["nom"]
    print(f"Référentiel chargé : {len(departements_ref):,} départements, {len(communes_ref):,} communes")
except Exception as erreur:
    print("Référentiel officiel indisponible :", erreur)
    print("Le notebook poursuit avec les codes administratifs.")

# On ne change pas les codes et on ajoute des colonnes de libellés.
df["dep_name"] = df["dep"].map(departements_ref)
df["com_name"] = df["com"].map(communes_ref)
df["dep_name"] = df["dep_name"].fillna("Département " + df["dep"].fillna("inconnu"))
df["com_name"] = df["com_name"].fillna("Commune " + df["com"].fillna("inconnue"))

display(df[["dep", "dep_name", "com", "com_name"]].drop_duplicates().head(10))
```

#### Cellule 7 — 5.5 Normalisation des dates et des heures

```python
# Créer la date depuis jour/mois/an si le champ date est absent ou incorrect.
# La conversion errors='coerce' transforme les dates impossibles en NaT.
date_existante = pd.to_datetime(df["date"], errors="coerce", dayfirst=False)
parties = pd.DataFrame({
    "year": pd.to_numeric(df["an"], errors="coerce"),
    "month": pd.to_numeric(df["mois"], errors="coerce"),
    "day": pd.to_numeric(df["jour"], errors="coerce"),
}, index=df.index)
date_reconstruite = pd.to_datetime(parties, errors="coerce")
date_finale = date_existante.where(date_existante.notna(), date_reconstruite)
df["date"] = date_finale.dt.strftime("%Y-%m-%d").astype("string")

# Normaliser HHMM : accepter par exemple 130, 0130 ou 01:30.
hrmn = (df["hrmn"].astype("string").str.strip()
        .str.replace(":", "", regex=False)
        .str.replace(r"\\.0$", "", regex=True)
        .str.zfill(4))
heures_hhmm = pd.to_numeric(hrmn.str[:2], errors="coerce")
minutes_hhmm = pd.to_numeric(hrmn.str[2:4], errors="coerce")
format_hhmm_valide = heures_hhmm.between(0, 23) & minutes_hhmm.between(0, 59)

df["hrmn"] = hrmn
heure_existante = pd.to_numeric(df["heure"], errors="coerce")
df["heure"] = heure_existante.where(
    heure_existante.between(0, 23),
    heures_hhmm.where(format_hhmm_valide)
).astype("Int64")

print("Exemples de dates et heures normalisées :")
display(df[["date", "hrmn", "heure"]].head(10))
```

#### Cellule 8 — 5.6 Traitement des valeurs aberrantes

```python
# Règle métier retenue pour VMA : une vitesse autorisée doit être comprise
# entre 5 et 130 km/h. Les valeurs hors limites deviennent manquantes.
vma = pd.to_numeric(df["vma"], errors="coerce")
vma_aberrantes = vma.notna() & ~vma.between(5, 130)
nb_vma_aberrantes = int(vma_aberrantes.sum())
df["vma"] = vma.mask(vma_aberrantes).astype("Int64")

# Résumé IQR à titre de diagnostic pour les autres champs continus :
# on signale les observations sans les supprimer automatiquement.
def resume_iqr(serie):
    valeurs = pd.to_numeric(serie, errors="coerce").dropna()
    if valeurs.empty:
        return {"q1": None, "q3": None, "borne_basse": None,
                "borne_haute": None, "nb_suspectes": 0}
    q1, q3 = valeurs.quantile([0.25, 0.75])
    iqr = q3 - q1
    bas, haut = q1 - 1.5 * iqr, q3 + 1.5 * iqr
    return {
        "q1": float(q1), "q3": float(q3),
        "borne_basse": float(bas), "borne_haute": float(haut),
        "nb_suspectes": int(((valeurs < bas) | (valeurs > haut)).sum())
    }

rapport_aberrantes = {
    "vma_hors_5_130_mise_manquante": nb_vma_aberrantes,
    "lartpc_iqr": resume_iqr(df["lartpc"]),
    "larrout_iqr": resume_iqr(df["larrout"]),
}
print(json.dumps(rapport_aberrantes, ensure_ascii=False, indent=2))
```

#### Cellule 9 — 5.7 Validation des coordonnées géographiques

```python
# Validation générale des plages WGS84, puis tentative d'inversion lat/long.
# Pour une validation départementale précise, charger un GeoJSON des limites
# administratives et remplacer le contrôle global par un test point-dans-polygone.
lat = pd.to_numeric(df["lat"], errors="coerce")
lon = pd.to_numeric(df["long"], errors="coerce")
coord_plage_valide = lat.between(-90, 90) & lon.between(-180, 180)
coord_absente = lat.isna() | lon.isna() | ((lat == 0) & (lon == 0))

# Une inversion évidente est détectée lorsque les coordonnées originales
# violent les plages latitude/longitude mais que leur permutation les respecte.
lat_inverse_valide = lon.between(-90, 90) & lat.between(-180, 180)
coord_a_inverser = ~coord_plage_valide & lat_inverse_valide & ~coord_absente

lat_corrige = lat.copy()
lon_corrige = lon.copy()
lat_corrige.loc[coord_a_inverser] = lon.loc[coord_a_inverser]
lon_corrige.loc[coord_a_inverser] = lat.loc[coord_a_inverser]

coord_valide = (lat_corrige.between(-90, 90) & lon_corrige.between(-180, 180) & ~coord_absente)
coord_invalide = ~coord_valide

df["lat"] = lat_corrige.where(coord_valide)
df["long"] = lon_corrige.where(coord_valide)
df["coord_valid"] = coord_valide.astype("int8")
df["coord_corrected"] = coord_a_inverser.astype("int8")

print("Coordonnées valides :", int(coord_valide.sum()))
print("Coordonnées inversées puis corrigées :", int(coord_a_inverser.sum()))
print("Coordonnées invalides ou absentes :", int(coord_invalide.sum()))
```

#### Cellule 10 — 5.8 Vérification de la cohérence des données

```python
# Vérifications temporelles et clés primaires.
dates = pd.to_datetime(df["date"], format="%Y-%m-%d", errors="coerce")
heures = pd.to_numeric(df["heure"], errors="coerce")

raisons = pd.DataFrame(index=df.index)
raisons["num_acc_manquant"] = df["Num_Acc"].isna()
raisons["id_vehicule_manquant"] = df["id_vehicule"].isna()
raisons["id_usager_manquant"] = df["id_usager"].isna()
raisons["date_invalide"] = dates.isna()
raisons["heure_invalide"] = ~heures.between(0, 23)

# Construire une raison lisible pour chaque enregistrement rejeté.
masque_rejet = raisons.any(axis=1)
rejets = df.loc[masque_rejet].copy()
rejets["motif_rejet"] = raisons.loc[masque_rejet].apply(
    lambda ligne: ";".join(ligne.index[ligne].tolist()), axis=1
)

# Les enregistrements valides sont conservés. Si une clé usager apparaît
# plusieurs fois, garder la première ligne et compter les doublons de clé.
donnees_nettoyees = df.loc[~masque_rejet].copy()
doublons_id_usager = int(donnees_nettoyees.duplicated(subset=["id_usager"]).sum())
donnees_nettoyees = donnees_nettoyees.drop_duplicates(
    subset=["id_usager"], keep="first"
).copy()

print(f"Enregistrements rejetés : {len(rejets):,}")
print(f"Doublons de clé id_usager retirés : {doublons_id_usager:,}")
print(f"Enregistrements retenus : {len(donnees_nettoyees):,}")
```

#### Cellule 11 — 5.9 Comparaison avant/après nettoyage

```python
# Mesurer les indicateurs sur les lignes retenues.
manquants_final = int(donnees_nettoyees.isna().sum().sum())
comparaison = pd.DataFrame([
    {"indicateur": "Nombre de lignes", "avant": len(df_raw), "après": len(donnees_nettoyees)},
    {"indicateur": "Nombre de colonnes", "avant": len(df_raw.columns), "après": len(donnees_nettoyees.columns)},
    {"indicateur": "Doublons exacts", "avant": doublons_exacts_initial, "après": int(donnees_nettoyees.duplicated().sum())},
    {"indicateur": "Cellules manquantes", "avant": cellules_manquantes_initial, "après": manquants_final},
    {"indicateur": "Enregistrements rejetés", "avant": 0, "après": len(rejets)},
    {"indicateur": "Coordonnées invalides ou absentes", "avant": int(coord_invalide.sum()), "après": int((donnees_nettoyees["coord_valid"] == 0).sum())},
])
display(comparaison)
```

#### Cellule 12 — 5.10 Exportation et téléchargement des fichiers

```python
# Export CSV compatible avec Excel et Google Sheets.
donnees_nettoyees.to_csv(FICHIER_NETTOYE, index=False, encoding="utf-8-sig")
rejets.to_csv(FICHIER_REJETS, index=False, encoding="utf-8-sig")

# Rapport de qualité récapitulatif.
rapport = {
    "fichier_source": str(FICHIER_SOURCE.name),
    "fichier_nettoye": str(FICHIER_NETTOYE),
    "lignes_initiales": int(len(df_raw)),
    "lignes_nettoyees": int(len(donnees_nettoyees)),
    "lignes_rejetees": int(len(rejets)),
    "doublons_exacts_initialement": int(doublons_exacts_initial),
    "doublons_exacts_supprimes": int(doublons_exacts_supprimes),
    "doublons_id_usager_supprimes": int(doublons_id_usager),
    "nbv_erreurs_converties_en_manquant": int(nbv_erreurs),
    "ages_reconstitues": int(ages_reconstitues),
    "vma_aberrantes_mises_en_manquant": int(nb_vma_aberrantes),
    "coordonnees_valides": int(coord_valide.sum()),
    "coordonnees_corrigees": int(coord_a_inverser.sum()),
    "coordonnees_invalides_ou_absentes": int(coord_invalide.sum()),
    "cellules_manquantes_avant": int(cellules_manquantes_initial),
    "cellules_manquantes_apres": int(manquants_final),
    "valeurs_manquantes_par_colonne_apres": {
        str(k): int(v) for k, v in donnees_nettoyees.isna().sum().items() if v > 0
    },
    "diagnostic_valeurs_aberrantes": rapport_aberrantes,
}
with open(FICHIER_RAPPORT, "w", encoding="utf-8") as fichier:
    json.dump(rapport, fichier, ensure_ascii=False, indent=2)

print("Fichiers créés :")
print(FICHIER_NETTOYE.resolve())
print(FICHIER_REJETS.resolve())
print(FICHIER_RAPPORT.resolve())

# Déclencher le téléchargement du CSV nettoyé dans Google Colab.
try:
    from google.colab import files
    files.download(str(FICHIER_NETTOYE))
except ImportError:
    print("Téléchargement automatique disponible uniquement dans Google Colab.")
```

## 3. Architecture & Optimisation de la Base (`base_final_clean.sqlite`)

### 3.1 Résolution du problème de multiplication statistique (Many-to-Many)
Dans le CSV plat d'origine (`base_finale.csv`), un accident impliquant 2 véhicules et 3 usagers apparaît **3 fois**. Effectuer un simple `COUNT(*)` ou `GROUP BY heure` sur le fichier plat fausserait tous les indicateurs (en comptant 125 187 au lieu de 54 402 accidents).

Nous avons donc normalisé la base en **schéma relationnel** dans `base_final_clean.sqlite` :
1. **`departments`** (`dep_code` PK, `dep_name`, `region_code`, `region_name`, `is_overseas`) — 107 lignes.
2. **`cities`** (`com_code` PK, `city_name`, `dep_code` FK, `population`, `center_lat`, `center_lon`) — 11 285 lignes.
3. **`accidents`** (`num_acc` PK + colonnes caractéristiques/lieux + pré-agrégats exacts `max_grav`, `fatal_count`, `serious_count`, `slight_count`, `uninjured_count`, `vehicle_count`, `user_count`) — **exactement 54 402 lignes** (1 ligne = 1 accident).
4. **`vehicles`** (`id_vehicule` PK, `num_acc` FK, `catv`, `obs`, `obsm`, `choc`, `manv`, `motor`, etc.) — **92 654 lignes**.
5. **`road_users`** (`id_usager` PK, `num_acc` FK, `id_vehicule` FK, `catu`, `grav`, `sexe`, `age`, `trajet`, `secu1`–`3`, etc.) — **125 187 lignes**.
6. **Tables de gouvernance et suivi :** `import_history`, `data_quality_reports`, `prediction_results`.

### 3.2 Indexation B-Tree et optimisation SQLite
Vingt-trois (23) index dédiés ont été créés (dont les index composites `(dep_code, heure)` et `(com_code, heure)` pour les profils 24h instantanés) :
- Villes & Départements : `idx_cities_pk`, `idx_cities_dep`, `idx_cities_name`, `idx_accidents_com`, `idx_accidents_dep`
- Temps & Sévérité : `idx_accidents_date`, `idx_accidents_heure`, `idx_accidents_mois`, `idx_accidents_weekday`, `idx_accidents_grav`
- Composites Ville/Dép × Heure : `idx_accidents_dep_heure`, `idx_accidents_com_heure`
- Coordonnées & Entités liées : `idx_accidents_coords`, `idx_vehicles_acc`, `idx_vehicles_catv`, `idx_users_acc`, `idx_users_veh`, `idx_users_catu`, `idx_users_grav`
- Mode SQLite **WAL** (`PRAGMA journal_mode=WAL`) activé pour la concurrence lecture/écriture sous FastAPI.

---

## 4. Pipeline Data Science & Machine Learning (`backend/ml_pipeline.py`)

### 4.1 Pourquoi une grille d'exposition spatio-temporelle (sans biais ni fuite de données) ?
Le fichier BAAC ne recense que les événements **positifs** (les accidents survenus). Entraîner un classifieur uniquement sur ces lignes ne permet pas d'estimer la probabilité d'occurrence d'un accident.

Nous avons donc construit la **grille complète d'exposition spatio-temporelle** pour toute l'année 2024 :
$$\text{366 jours} \times \text{24 heures} \times \text{107 départements} = \mathbf{939\ 888\text{ créneaux horaires}}$$
- **Créneaux positifs ($\ge 1$ accident) :** `49 753` (`5,294%`)
- **Créneaux sans accident ($0$ accident) :** `890 135` (`94,706%`)

### 4.2 Protocole anti-fuite de données (Zero Data Leakage)
- **Découpage chronologique strict (Out-of-Time) :**
  - **Entraînement :** Janvier à Septembre 2024 (`mois <= 9`).
  - **Validation / Test :** Octobre à Décembre 2024 (`mois >= 10`).
- **Encodage bayésien lissé sans fuite :** les taux historiques par département (`dep_base_rate`), par `(département, heure)` (`dep_hour_rate`, lissage $m = 20$) et par `(département, jour_semaine)` (`dep_weekday_rate`) sont calculés **strictement sur la fenêtre d'entraînement** lors du benchmark.
- **Variables cycliques temporelles :** `heure_sin`, `heure_cos`, `mois_sin`, `mois_cos`, `is_weekend`, `is_rush_hour`, `is_night`.

### 4.3 Comparaison des 3 familles de modèles — Occurrence horaire
Évaluation sur la période hors-échantillon **Octobre–Décembre 2024** :

| Modèle | ROC-AUC | PR-AUC | Brier Score | Log-Loss | Statut |
|---|---:|---:|---:|---:|---|
| Logistic Regression | 0.7708 | 0.2018 | 0.0466 | 0.1821 | Benchmark |
| **Random Forest** | **0.7877** | **0.2119** | **0.0456** | **0.1760** | **Sélectionné** |
| Gradient Boosting (`HistGradientBoosting`) | 0.7843 | 0.2103 | 0.0457 | 0.1772 | Benchmark |

**Variables les plus explicatives (Importance par permutation sur ROC-AUC) :**
1. `dep_hour_rate` (`0.05773`) — Profil horaire spécifique du département
2. `dep_weekday_rate` (`0.01748`) — Effet jour de la semaine × département
3. `dep_base_rate` (`0.00694`) — Niveau d'activité routière du département
4. `jour_semaine` (`0.00471`) et `heure` (`0.00428`)

### 4.4 Modèle de Gravité Conditionnelle (`P(Tué ou Hospitalisé | Accident)`)
En complément, un second modèle prédit la probabilité qu'un accident survenu soit grave ou mortel (`max_grav` $\in \{2, 3\}$, taux de base `36,13%`) à partir des conditions routières et environnementales (`dep_code`, `catr`, `vma`, `agg`, `int_type`, `atm`, `lum`, `heure`, `jour_semaine`, `mois`) :

| Modèle | ROC-AUC | PR-AUC | Brier Score | Log-Loss | Statut |
|---|---:|---:|---:|---:|---|
| Logistic Regression | 0.7724 | 0.6458 | 0.1815 | 0.5421 | Benchmark |
| Random Forest | 0.7594 | 0.6302 | 0.1881 | 0.5591 | Benchmark |
| **Gradient Boosting (`HistGradientBoosting`)** | **0.7787** | **0.6513** | **0.1792** | **0.5364** | **Sélectionné** |

**Principaux facteurs de gravité (Importance par permutation) :**
1. `dep_code` (`0.10602`) — Contraste fort entre zones rurales/interurbaines et zones urbaines denses
2. `catr` (`0.05222`) — Catégorie de route (autoroute / départementale vs voie communale)
3. `vma` (`0.01782`) — Vitesse maximale autorisée
4. `agg` (`0.01743`) — Hors agglomération vs en agglomération

### 4.5 Explicabilité temps réel et persistance
Les pipelines retenus sont sérialisés avec `joblib` dans `ml/artifacts/` (`occurrence_model.joblib`, `severity_model.joblib`, `exposure_rates.joblib`, `ml_metadata.json`). Chaque prédiction via `POST /api/ml/predict` calcule en direct la courbe de risque sur 24 heures, l'indice de risque relatif par rapport à la moyenne nationale, et les contributions marginales contrefactuelles de chaque facteur, tout en journalisant le résultat dans `prediction_results`.

---

## 5. Déploiement Docker Unifié (Image Unique)

L'application complète (Frontend React/Vite + Backend FastAPI/WebSocket + Modèles ML + Base SQLite nettoyée) est empaquetée dans **une seule image Docker** via un build multi-étapes dans `Dockerfile` :

```bash
docker build -t road-safety-france .
docker run -p 8000:8000 road-safety-france
```
Ou via Docker Compose (`docker-compose.yml`) :
```bash
docker compose up --build
```
L'application complète (interface web + API `/api/*` + WebSocket `/ws/simulation`) est alors accessible sur un unique port : `http://localhost:8000`.


