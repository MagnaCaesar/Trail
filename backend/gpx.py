"""
backend/gpx.py — Parsing des fichiers GPX
"""

import gpxpy
from backend.metrics import haversine


def parse_extensions(p):
    ext = {}
    if not p.extensions:
        return ext
    for el in p.extensions:
        tag = el.tag.split('}')[-1].lower()
        for child in el:
            ctag = child.tag.split('}')[-1].lower()
            if ctag in ('hr', 'heartrate'):
                try: ext['hr'] = int(child.text)
                except (ValueError, TypeError): pass
            elif ctag in ('cad', 'cadence'):
                try: ext['cad'] = int(child.text) * 2
                except (ValueError, TypeError): pass
            elif ctag == 'atemp':
                try: ext['temp'] = float(child.text)
                except (ValueError, TypeError): pass
        if tag in ('hr', 'heartrate'):
            try: ext['hr'] = int(el.text)
            except (ValueError, TypeError): pass
        elif tag in ('cad', 'cadence'):
            try: ext['cad'] = int(el.text) * 2
            except (ValueError, TypeError): pass
    return ext


def parse_gpx(fichier):
    """Retourne une liste de points dict depuis un fichier GPX."""
    try:
        gpx = gpxpy.parse(fichier)
    except Exception as e:
        raise ValueError(f'Fichier GPX invalide : {e}')

    points_data = []
    for track in gpx.tracks:
        for segment in track.segments:
            for p in segment.points:
                points_data.append({
                    'lat':  p.latitude,
                    'lon':  p.longitude,
                    'alt':  p.elevation or 0.0,
                    'time': p.time.timestamp() if p.time else None,
                    **parse_extensions(p),
                })

    if not points_data:
        raise ValueError('Aucun point GPX trouvé')

    return points_data
