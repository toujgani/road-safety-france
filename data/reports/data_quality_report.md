# Data Quality & ETL Audit Report — `base_final_clean`

**Generated at:** `2026-12-09T15:14:43.192784+00:00`  
**Original source file (preserved untouched):** `base_finale.csv`  
**Backup archive:** `data\raw\base_finale_backup.csv`  
**Cleaned relational database:** `base_final_clean.sqlite`  
**Cleaned flat CSV:** `data\processed\base_final_clean.csv`  

## 1. Record & Entity Summary

| Metric | Count |
|---|---:|
| Original road-user records | 125,187 |
| Cleaned road-user records | 125,187 |
| Exact / PK duplicates removed | 0 |
| Rejected records | 0 |
| Unique accidents (`Num_Acc`) | 54,402 |
| Unique vehicles (`id_vehicule`) | 92,654 |
| Unique road users (`id_usager`) | 125,187 |
| Departments | 107 |
| Communes / Cities (`com`) | 11,285 (11,264 matched to INSEE COG names) |

## 2. Final Data Quality Indicators

- **Record retention rate:** 100.0%
- **Core analytical fields completeness:** 99.9999%
- **Overall cell completeness:** 87.1%
- **Coordinate validity rate:** 99.9945%
- **Referential integrity:** 100.0%

## 3. Cleaning Operations Documented

| Operation | Records Affected | Details |
|---|---:|---|
| Exact duplicate row check & removal | 0 | Checked full-row duplicates across all 60 columns. |
| Remove UTF-8 non-breaking spaces (\xa0) from identifiers & PR markers | 251,656 | id_usager: 125187, id_vehicule: 125187, pr: 108, pr1: 1174 |
| Normalize French decimal commas (,) to float in lartpc & larrout | 14,053 | lartpc: 21 values, larrout: 14032 values |
| Replace Excel token '#VALEURMULTI' in nbv with NULL | 112 | Preserved records without inventing lane counts. |
| Nullify out-of-bounds speed limits (vma < 5 or vma > 130 km/h) | 106 | Values such as 1–4 or 300–900 km/h set to NULL rather than guessed. |
| Recompute missing age from (an - an_nais) where an_nais is valid (0–115 yrs) | 6 | 6 rows had an_nais without age (centenarians 1914–1923). |
| Validate and repair swapped/sign-flipped GPS coordinates using department GeoJSON bounds | 29 | Repaired 7 swapped-axis accidents + 2 swapped+sign accidents (24 user rows). Nullified 3 unrecoverable out-of-bounds accidents (5 user rows) with coord_valid=0. |

## 4. Missing Values Summary (Post-Cleaning)

| Column | Missing Count | % Missing |
|---|---:|---:|
| `lartpc` | 125,104 | 99.93% |
| `occutc` | 122,980 | 98.24% |
| `etatp` | 114,932 | 91.81% |
| `secu3` | 113,133 | 90.37% |
| `v2` | 112,144 | 89.58% |
| `larrout` | 78,997 | 63.10% |
| `locp` | 61,771 | 49.34% |
| `actp` | 61,726 | 49.31% |
| `secu2` | 53,813 | 42.99% |
| `pr1` | 39,054 | 31.20% |
| `pr` | 38,854 | 31.04% |
| `v1` | 25,697 | 20.53% |
| `voie` | 15,303 | 12.22% |
| `circ` | 7,801 | 6.23% |
| `adr` | 5,679 | 4.54% |
| `nbv` | 3,928 | 3.14% |
| `vma` | 3,526 | 2.82% |
| `vosp` | 2,730 | 2.18% |
| `trajet` | 2,626 | 2.10% |
| `an_nais` | 2,579 | 2.06% |
| `age` | 2,579 | 2.06% |
| `sexe` | 2,395 | 1.91% |
| `secu1` | 2,103 | 1.68% |
| `infra` | 1,197 | 0.96% |
| `motor` | 240 | 0.19% |
| `senc` | 83 | 0.07% |
| `choc` | 56 | 0.04% |
| `obs` | 35 | 0.03% |
| `obsm` | 35 | 0.03% |
| `manv` | 31 | 0.02% |
| `prof` | 19 | 0.02% |
| `plan` | 17 | 0.01% |
| `col` | 13 | 0.01% |
| `surf` | 12 | 0.01% |
| `situ` | 10 | 0.01% |
| `lat` | 5 | 0.00% |
| `long` | 5 | 0.00% |
| `place` | 3 | 0.00% |
| `catv` | 1 | 0.00% |
