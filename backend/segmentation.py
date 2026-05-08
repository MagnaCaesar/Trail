"""
backend/segmentation.py — Découpage de la trace en segments par pente
"""

from backend.metrics import haversine, smooth_by_distance


# ── Classifications ───────────────────────────────────────────────────────────

def classify_grade_3(g):
    """3 catégories pour la segmentation initiale."""
    if g >  4: return 'montée'
    if g < -4: return 'descente'
    return 'plat'

def classify_grade_display(g):
    """5 catégories pour l'affichage final."""
    if g < -8:  return 'descente_raide'
    if g < -3:  return 'descente'
    if g <  3:  return 'plat'
    if g <  8:  return 'montée'
    return 'montée_raide'

CAT_LABELS = {
    'descente_raide': 'Descente raide',
    'descente':       'Descente',
    'plat':           'Plat',
    'montée':         'Montée',
    'montée_raide':   'Montée raide',
}

CAT_ICONS = {
    'descente_raide': '⬇',
    'descente':       '↘',
    'plat':           '→',
    'montée':         '↗',
    'montée_raide':   '⬆',
}


# ── Segmentation ──────────────────────────────────────────────────────────────

def segment_by_slope(points_data):
    n = len(points_data)

    dists = [
        haversine(points_data[i]['lat'], points_data[i]['lon'],
                  points_data[i + 1]['lat'], points_data[i + 1]['lon'])
        for i in range(n - 1)
    ]
    total_dist = sum(dists)
    merge_dist = max(600, total_dist * 0.08)

    grades = [0.0]
    for i in range(1, n):
        d    = dists[i - 1]
        dalt = points_data[i]['alt'] - points_data[i - 1]['alt']
        grades.append((dalt / d * 100) if d > 1 else 0.0)
    grades_s = smooth_by_distance(grades, dists, window_m=100)

    # Passe 1 : segments bruts
    raw   = []
    start = 0
    for i in range(1, n):
        if classify_grade_3(grades_s[i]) != classify_grade_3(grades_s[i - 1]):
            raw.append({'start': start, 'end': i - 1,
                        'cat3': classify_grade_3(grades_s[i - 1])})
            start = i
    raw.append({'start': start, 'end': n - 1,
                'cat3': classify_grade_3(grades_s[-1])})

    # Passe 2 : fusion adjacents même catégorie
    merged = [raw[0].copy()]
    for s in raw[1:]:
        if s['cat3'] == merged[-1]['cat3']:
            merged[-1]['end'] = s['end']
        else:
            merged.append(s.copy())

    def seg_dist(s):
        pts = points_data[s['start']: s['end'] + 1]
        return sum(
            haversine(pts[j]['lat'], pts[j]['lon'],
                      pts[j + 1]['lat'], pts[j + 1]['lon'])
            for j in range(len(pts) - 1)
        )

    # Passe 3 : fusion segments trop courts
    changed = True
    while changed and len(merged) > 1:
        changed = False
        new_merged = []
        i = 0
        while i < len(merged):
            if i < len(merged) - 1 and seg_dist(merged[i]) < merge_dist:
                merged[i + 1] = {
                    'start': merged[i]['start'],
                    'end':   merged[i + 1]['end'],
                    'cat3':  merged[i + 1]['cat3'],
                }
                changed = True
                i += 1
            else:
                new_merged.append(merged[i])
                i += 1
        if new_merged:
            merged = new_merged

    # Passe 4 : ré-fusion adjacents même catégorie
    final = [merged[0].copy()]
    for s in merged[1:]:
        if s['cat3'] == final[-1]['cat3']:
            final[-1]['end'] = s['end']
        else:
            final.append(s.copy())

    # Passe 5 : fusion finale sur pente moyenne réelle
    def seg_grade_avg_real(seg):
        s, e = seg['start'], seg['end']
        dw = dt = 0.0
        for j in range(e - s):
            dw += grades_s[s + j + 1] * dists[s + j]
            dt += dists[s + j]
        return (dw / dt) if dt > 0 else 0.0

    merged5 = [final[0].copy()]
    for seg in final[1:]:
        cat_prev = classify_grade_display(seg_grade_avg_real(merged5[-1]))
        cat_curr = classify_grade_display(seg_grade_avg_real(seg))
        if cat_curr == cat_prev:
            merged5[-1]['end'] = seg['end']
        else:
            merged5.append(seg.copy())

    return merged5, grades_s
