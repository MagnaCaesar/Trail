# GPX Analyzer — Trail Tool

Analyse de traces GPX pour trail, running et randonnée. Une seule page, zéro dépendance JS.

## Lancer l'app

```bash
pip install flask gpxpy
python app.py        # → http://127.0.0.1:5001
```

---

## Architecture

```
app.py                  Flask : route /upload → parse + calcule → JSON
backend/
  gpx.py               Parse le fichier GPX (gpxpy), extrait FC/cadence/temp
  metrics.py           Haversine, GAP factor, effort-km, lissage de signal
  segmentation.py      Découpe la trace en segments par pente (5 passes)
static/js/
  segments.js          Segmentation JS + métriques + rendu des cartes
  map.js               Carte Leaflet : tracé coloré, sélection bidirectionnelle
  charts.js            Graphique Canvas multi-séries, fills colorés, tooltips
  main.js              Contrôleur : upload, stats globales, zones FC, donut SVG
static/css/style.css   Design tokens light/dark, composants, responsive
templates/index.html   SPA HTML (une seule page)
```

## Philosophie

**Backend léger, frontend autonome.**  
Flask calcule tout une fois au moment de l'upload et retourne un JSON complet. Après ça, tout se passe dans le navigateur — pas d'appel réseau supplémentaire.

**Segmentation dupliquée intentionnellement.**  
L'algorithme de segmentation existe en Python (backend, au chargement) et en JS (frontend, pour les sliders de calibration). La version JS permet de recalculer les segments en temps réel sans aller-retour serveur. Les deux implémentations suivent la même logique : lissage GPS → classification pente → fusion des courts segments.

**Partage de scope global entre scripts.**  
Les 4 fichiers JS partagent des variables globales (`_gpxData`, `_segments`, `_maps`, `CAT_COLORS`…) via le scope lexical des `<script>` non-modulaires. Ordre de chargement : `segments.js` → `map.js` → `charts.js` → `main.js`.

**Zéro framework JS.**  
Canvas HTML5 pour les graphiques, SVG inline pour le donut FC, Leaflet pour la carte. Pas de React, Vue, Chart.js ni bundler.

---

## Données retournées par `/upload`

| Champ | Description |
|---|---|
| `distance_km`, `denivele_pos/neg` | Métriques de base |
| `alt_min`, `alt_max` | Altitude min/max |
| `duree_sec`, `allure` | Durée et allure moyenne (si timestamps GPX) |
| `effort_km` | Km-effort = dist + D+/100 + D−/200 |
| `has_time`, `has_hr`, `has_cad` | Disponibilité des données optionnelles |
| `hr_stats` | FC moyenne, max, min |
| `points` | Points bruts `{lat, lon, alt, t, hr}` pour carte et zones FC |
| `chart` | Séries subsamplées à 600 pts : dist / alt / speed / gap / grade / vam / hr / cad |
| `segments` | Segments avec : cat (5 niveaux), grade_avg, dist_km, allure, GAP, VAM, hr_avg |

## Couleurs des segments

Définies une seule fois dans `segments.js` → `CAT_COLORS`, utilisées partout (carte, graphique, cards) :

| Catégorie | Couleur |
|---|---|
| Montée raide (≥ 8%) | `#dc2626` rouge |
| Montée (3–8%) | `#ea580c` orange |
| Plat (−3 à +3%) | `#2563eb` bleu |
| Descente (−3 à −8%) | `#16a34a` vert |
| Descente raide (≤ −8%) | `#7c3aed` violet |

## Zones FC

Calculées côté frontend uniquement, pondérées par le temps entre points GPS (timestamps `p.t`). Les seuils Z1–Z5 utilisent la FC de réserve (Karvonen) : `rel = (fc - fcRepos) / (fcMax - fcRepos) * 100`.
