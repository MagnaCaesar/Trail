"""
GPX Analyzer — app.py
"""

from flask import Flask, render_template, request, jsonify
from backend.gpx import parse_gpx
from backend.segmentation import segment_by_slope, classify_grade_display, CAT_LABELS, CAT_ICONS
from backend.metrics import haversine, gap_factor, effort_km, smooth, subsample

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/upload', methods=['POST'])
def upload():
    fichier = request.files.get('fichier_gpx')
    if not fichier:
        return jsonify({'erreur': 'Aucun fichier reçu'}), 400
    if not fichier.filename.lower().endswith('.gpx'):
        return jsonify({'erreur': 'Le fichier doit être au format .gpx'}), 400

    try:
        points_data = parse_gpx(fichier)
    except ValueError as e:
        return jsonify({'erreur': str(e)}), 400

    # Séries de données
    distance_m   = 0.0
    denivele_pos = 0.0
    denivele_neg = 0.0
    altitudes    = [p['alt'] for p in points_data]

    serie_dist  = [0.0]
    serie_alt   = [points_data[0]['alt']]
    serie_speed = []
    serie_gap   = []
    serie_grade = []
    serie_vam   = []
    serie_hr    = []
    serie_cad   = []
    serie_temp  = []

    has_time = any(p['time'] for p in points_data)

    for i in range(1, len(points_data)):
        p0, p1 = points_data[i - 1], points_data[i]
        d    = haversine(p0['lat'], p0['lon'], p1['lat'], p1['lon'])
        dalt = p1['alt'] - p0['alt']
        grade = (dalt / d * 100) if d > 1 else 0.0

        distance_m += d
        serie_dist.append(distance_m)
        serie_alt.append(p1['alt'])
        serie_grade.append(round(grade, 1))

        if dalt > 0: denivele_pos += dalt
        else:        denivele_neg += abs(dalt)

        if has_time and p0['time'] and p1['time']:
            dt = p1['time'] - p0['time']
            if dt > 0:
                speed_ms = d / dt
                if speed_ms * 3.6 < 60:
                    factor = gap_factor(grade)
                    serie_speed.append(round(speed_ms * 3.6, 2))
                    serie_gap.append(round(min(speed_ms * factor * 3.6, 60), 2))
                    serie_vam.append(round(min((dalt / dt * 3600) if dalt > 0 else 0, 3000)))
                else:
                    serie_speed.append(serie_speed[-1] if serie_speed else 0)
                    serie_gap.append(serie_gap[-1]     if serie_gap   else 0)
                    serie_vam.append(0)
            else:
                serie_speed.append(serie_speed[-1] if serie_speed else 0)
                serie_gap.append(serie_gap[-1]     if serie_gap   else 0)
                serie_vam.append(0)

        if 'hr'   in p1: serie_hr.append(p1['hr'])
        if 'cad'  in p1: serie_cad.append(p1['cad'])
        if 'temp' in p1: serie_temp.append(p1['temp'])

    serie_speed = smooth(serie_speed, 10)
    serie_gap   = smooth(serie_gap,   10)
    serie_grade = smooth(serie_grade, 15)
    serie_vam   = smooth(serie_vam,   10)

    # Stats temporelles
    duree_sec  = 0
    duree_str  = None
    allure_str = None
    allure_ref_kmh    = 0
    allure_ref_min_km = 0

    t0 = points_data[0]['time']
    t1 = points_data[-1]['time']
    if t0 and t1:
        duree_sec = t1 - t0
        h = int(duree_sec // 3600)
        m = int((duree_sec % 3600) // 60)
        duree_str = f"{h}h{m:02d}"
        if distance_m > 0:
            sec_km     = duree_sec / (distance_m / 1000)
            allure_str = f"{int(sec_km // 60)}'{int(sec_km % 60):02d}\"/km"
            allure_ref_kmh    = (distance_m / 1000) / (duree_sec / 3600)
            allure_ref_min_km = 60 / allure_ref_kmh

    # Stats FC
    hr_stats = None
    if serie_hr:
        hr_stats = {
            'avg': round(sum(serie_hr) / len(serie_hr)),
            'max': max(serie_hr),
            'min': min(serie_hr),
        }

    cad_avg = round(sum(serie_cad) / len(serie_cad)) if serie_cad else None

    # Segmentation
    raw_segments, grades_s = segment_by_slope(points_data)
    segments_out = []

    for i, seg in enumerate(raw_segments):
        s, e = seg['start'], seg['end']
        pts  = points_data[s: e + 1]
        if len(pts) < 2:
            continue

        seg_dists = [haversine(pts[j]['lat'], pts[j]['lon'],
                               pts[j + 1]['lat'], pts[j + 1]['lon'])
                     for j in range(len(pts) - 1)]
        seg_d    = sum(seg_dists)
        dalt_seg = pts[-1]['alt'] - pts[0]['alt']
        dpos_seg = sum(max(0, pts[j + 1]['alt'] - pts[j]['alt']) for j in range(len(pts) - 1))
        dneg_seg = sum(max(0, pts[j]['alt'] - pts[j + 1]['alt']) for j in range(len(pts) - 1))
        dw_grade  = sum(grades_s[s + j + 1] * seg_dists[j] for j in range(len(seg_dists)))
        grade_avg = (dw_grade / seg_d) if seg_d > 0 else 0.0

        allure_s = gap_s = vam_s = None
        dt_seg = None
        if has_time and pts[0]['time'] and pts[-1]['time']:
            dt_seg = pts[-1]['time'] - pts[0]['time']
            if dt_seg > 0 and seg_d > 0:
                spd    = seg_d / dt_seg
                factor = gap_factor(grade_avg)
                gap    = spd * factor
                sec    = 1000 / spd
                gsc    = 1000 / gap
                allure_s = f"{int(sec // 60)}'{int(sec % 60):02d}\"/km"
                gap_s    = f"{int(gsc // 60)}'{int(gsc % 60):02d}\"/km"
                if dalt_seg > 0:
                    vam_s = f"{round(dalt_seg / dt_seg * 3600)} m/h"

        hr_vals = [p['hr'] for p in pts if 'hr' in p]
        hr_avg  = round(sum(hr_vals) / len(hr_vals)) if hr_vals else None

        cat_display = classify_grade_display(grade_avg)
        segments_out.append({
            'num':       i + 1,
            'label':     CAT_LABELS.get(cat_display, cat_display),
            'icon':      CAT_ICONS.get(cat_display, ''),
            'cat':       cat_display,
            'start_idx': s,
            'end_idx':   e,
            'start_km':  round(serie_dist[s] / 1000, 3),
            'end_km':    round(serie_dist[e] / 1000, 3),
            'dist_km':   round(seg_d / 1000, 2),
            'dist_m':    round(seg_d),
            'grade_avg': round(grade_avg, 1),
            'dalt':      round(dalt_seg),
            'dpos':      round(dpos_seg),
            'dneg':      round(dneg_seg),
            'allure':    allure_s,
            'gap':       gap_s,
            'vam':       vam_s,
            'hr_avg':    hr_avg,
            'duree_sec': round(dt_seg) if dt_seg else None,
        })

    dist_km = [round(d / 1000, 3) for d in serie_dist]

    return jsonify({
        'distance_km':        round(distance_m / 1000, 2),
        'denivele_pos':       round(denivele_pos),
        'denivele_neg':       round(denivele_neg),
        'alt_min':            round(min(altitudes)),
        'alt_max':            round(max(altitudes)),
        'duree':              duree_str,
        'duree_sec':          round(duree_sec),
        'allure':             allure_str,
        'allure_ref_kmh':     round(allure_ref_kmh, 2),
        'allure_ref_min_km':  round(allure_ref_min_km, 2),
        'hr_stats':           hr_stats,
        'cad_avg':            cad_avg,
        'has_time':           has_time,
        'has_hr':             len(serie_hr) > 0,
        'has_cad':            len(serie_cad) > 0,
        'has_temp':           len(serie_temp) > 0,
        'effort_km':          effort_km(distance_m / 1000, denivele_pos, denivele_neg),

        'points': [
            {'lat': p['lat'], 'lon': p['lon'], 'alt': p['alt'],
             't':   p['time'] if p.get('time') else None,
             'hr':  p.get('hr')}
            for p in points_data
        ],

        'chart': {
            'dist':  subsample(dist_km),
            'alt':   subsample(serie_alt),
            'speed': subsample(serie_speed) if serie_speed else [],
            'gap':   subsample(serie_gap)   if serie_gap   else [],
            'grade': subsample(serie_grade) if serie_grade else [],
            'vam':   subsample(serie_vam)   if serie_vam   else [],
            'hr':    subsample(serie_hr)    if serie_hr    else [],
            'cad':   subsample(serie_cad)   if serie_cad   else [],
            'temp':  subsample(serie_temp)  if serie_temp  else [],
        },

        'segments': segments_out,
    })


if __name__ == '__main__':
    import os
    debug = os.environ.get('FLASK_DEBUG', '0') == '1'
    app.run(debug=debug, port=5000)
