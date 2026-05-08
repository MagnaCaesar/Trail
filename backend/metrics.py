"""
backend/metrics.py — Calculs géographiques, effort et traitement du signal
"""

import math


# ── Géographie ────────────────────────────────────────────────────────────────

def haversine(lat1, lon1, lat2, lon2):
    R = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi/2)**2 + math.cos(phi1)*math.cos(phi2)*math.sin(dlam/2)**2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


# ── Effort / GAP ──────────────────────────────────────────────────────────────

def gap_factor(grade_pct):
    i = max(-0.10, min(0.45, grade_pct / 100.0))
    cost = 155.4*i**5 - 30.4*i**4 - 43.3*i**3 + 46.3*i**2 + 19.5*i + 3.6
    return max(0.1, cost / 3.6)

def effort_km(distance_km, denivele_pos, denivele_neg):
    return round(distance_km + denivele_pos / 100 + denivele_neg / 200, 1)


# ── Signal processing ─────────────────────────────────────────────────────────

def smooth(data, window=5):
    if len(data) < window:
        return data
    half = window // 2
    return [
        round(sum(data[max(0, i - half): min(len(data), i + half + 1)]) /
              len(data[max(0, i - half): min(len(data), i + half + 1)]), 2)
        for i in range(len(data))
    ]

def smooth_by_distance(grades, dists, window_m=100):
    n    = len(grades)
    half = window_m / 2.0
    result = []
    for i in range(n):
        lo = hi = i
        d_lo = d_hi = 0.0
        while lo > 0 and d_lo + dists[lo - 1] <= half:
            lo  -= 1
            d_lo += dists[lo]
        while hi < n - 1 and d_hi + dists[hi] <= half:
            d_hi += dists[hi]
            hi  += 1
        result.append(round(sum(grades[lo: hi + 1]) / (hi - lo + 1), 2))
    return result

def subsample(lst, n=600):
    if len(lst) <= n:
        return lst
    step = len(lst) / n
    return [lst[round(i * step)] for i in range(n)]
