'use strict';

// ─── Tuiles ───────────────────────────────────────────────────────────────────
const TILE_PROVIDERS = {
    osm: {
        url:  'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        attr: '© OpenStreetMap contributors',
    },
    topo: {
        url:  'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
        attr: '© OpenTopoMap contributors',
    },
};

function buildTileLayer() {
    const p = TILE_PROVIDERS.osm;
    return L.tileLayer(p.url, { attribution: p.attr, maxZoom: 18 });
}

// gradeColor : délègue à CAT_COLORS de segments.js (chargé avant)
function gradeColor(grade) {
    if (grade >=  8) return CAT_COLORS['montée_raide'];
    if (grade >=  3) return CAT_COLORS['montée'];
    if (grade > -3)  return CAT_COLORS['plat'];
    if (grade > -8)  return CAT_COLORS['descente'];
    return CAT_COLORS['descente_raide'];
}

// ─── Position lat/lon à un km donné ──────────────────────────────────────────
function getPositionAtKm(points, targetKm) {
    let cumDist = 0;
    for (let i = 1; i < points.length; i++) {
        const d = haversine(points[i - 1], points[i]);
        cumDist += d;
        if (cumDist / 1000 >= targetKm) return points[i];
    }
    return points[points.length - 1];
}

// ─── Init carte Leaflet ───────────────────────────────────────────────────────
function initLeafletMap(containerId, points) {
    const map  = L.map(containerId, { zoomControl: true });
    const tile = buildTileLayer();
    tile.addTo(map);
    _tileLayers[containerId] = tile;

    // Marqueur départ
    L.marker([points[0].lat, points[0].lon], {
        icon: L.divIcon({
            html:      '<div class="map-marker map-marker--start"></div>',
            className: '',
            iconSize:  [14, 14],
            iconAnchor:[7, 7],
        }),
    }).addTo(map).bindPopup('<b>Départ</b>');

    // Marqueur arrivée
    const last = points[points.length - 1];
    L.marker([last.lat, last.lon], {
        icon: L.divIcon({
            html:      '<div class="map-marker map-marker--end"></div>',
            className: '',
            iconSize:  [14, 14],
            iconAnchor:[7, 7],
        }),
    }).addTo(map).bindPopup('<b>Arrivée</b>');

    map.fitBounds(points.map(p => [p.lat, p.lon]), { padding: [24, 24] });
    _maps[containerId] = map;

    return map;
}

// ─── Tracé segmenté (carte analyse) ──────────────────────────────────────────
function drawSegmentedTrack(containerId, points, segments) {
    const map = _maps[containerId];
    if (!map) return;

    // Supprimer l'ancien calque
    if (_trackLayer) { map.removeLayer(_trackLayer); }
    _trackLayer  = L.layerGroup().addTo(map);
    _segPolylines = {};

    segments.forEach(seg => {
        const start = seg.start_idx ?? seg.start ?? 0;
        const end   = seg.end_idx   ?? seg.end   ?? points.length - 1;
        const pts   = points.slice(start, end + 1);
        const color = gradeColor(seg.grade_avg);
        const latlngs = pts.map(p => [p.lat, p.lon]);

        const poly = L.polyline(latlngs, {
            color,
            weight:  5,
            opacity: 0.9,
        }).addTo(_trackLayer);

        poly.bindTooltip(
            `<strong>${seg.icon} ${seg.label}</strong><br>` +
            `${seg.dist_km} km — ${seg.grade_avg > 0 ? '+' : ''}${seg.grade_avg}%` +
            (seg.allure ? `<br>Allure : ${seg.allure}` : ''),
            { sticky: true }
        );

        _segPolylines[seg.num] = { poly, seg, color };

        poly.on('mouseover', () => {
            if (_activeSegNum !== seg.num) poly.setStyle({ weight: 7, opacity: 1 });
            document.querySelector(`.seg-card[data-seg-num="${seg.num}"]`)
                ?.classList.add('seg-card--hover');
        });
        poly.on('mouseout', () => {
            if (_activeSegNum !== seg.num) poly.setStyle({ weight: 5, opacity: 0.9 });
            document.querySelector(`.seg-card[data-seg-num="${seg.num}"]`)
                ?.classList.remove('seg-card--hover');
        });
        poly.on('click', e => {
            L.DomEvent.stopPropagation(e);
            activateSegment(seg.num, 'map');
        });
    });
}

// ─── Sélection bidirectionnelle carte ↔ liste ─────────────────────────────────
function activateSegment(num, source) {
    const prev = _activeSegNum;

    // Désactiver le précédent
    if (prev != null) {
        const pe = _segPolylines[prev];
        if (pe) pe.poly.setStyle({ color: pe.color, weight: 5, opacity: 0.9 });
        document.querySelector(`.seg-card[data-seg-num="${prev}"]`)
            ?.classList.remove('seg-card--active');
    }

    // Désélection si clic sur le même
    if (prev === num) {
        _activeSegNum = null;
        drawMainChart();
        return;
    }

    _activeSegNum = num;

    // Activer le nouveau
    const ne = _segPolylines[num];
    if (ne) ne.poly.setStyle({ color: '#ffdd00', weight: 8, opacity: 1 });

    const el = document.querySelector(`.seg-card[data-seg-num="${num}"]`);
    if (el) {
        el.classList.add('seg-card--active');
        if (source === 'map') el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // Centrer la carte sur le segment
    if (source !== 'map' && ne) {
        _maps['map-analyse']?.fitBounds(ne.poly.getBounds(), { padding: [40, 40] });
    }

    drawMainChart();
}
