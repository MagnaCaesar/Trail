'use strict';

// ─── Constantes ───────────────────────────────────────────────────────────────
const CAT_LABELS = {
    'montée_raide':   'Montée raide',
    'montée':         'Montée',
    'plat':           'Plat',
    'descente':       'Descente',
    'descente_raide': 'Descente raide',
};
const CAT_ICONS = {
    'montée_raide':   '⬆',
    'montée':         '↗',
    'plat':           '→',
    'descente':       '↘',
    'descente_raide': '⬇',
};
const CAT_COLORS = {
    'montée_raide':   '#dc2626',
    'montée':         '#ea580c',
    'plat':           '#2563eb',
    'descente':       '#16a34a',
    'descente_raide': '#7c3aed',
};

const DEFAULT_THRESHOLDS = {
    slopeUp:    5,
    slopeRaide: 15,
    minDist:    200,
    smoothWin:  100,
};

// ─── Haversine ────────────────────────────────────────────────────────────────
function haversine(p1, p2) {
    const R  = 6371000;
    const f1 = p1.lat * Math.PI / 180;
    const f2 = p2.lat * Math.PI / 180;
    const df = (p2.lat - p1.lat) * Math.PI / 180;
    const dl = (p2.lon - p1.lon) * Math.PI / 180;
    const a  = Math.sin(df / 2) ** 2
             + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildCumDist(points) {
    const cum = [0];
    for (let i = 1; i < points.length; i++) {
        cum.push(cum[i - 1] + haversine(points[i - 1], points[i]));
    }
    return cum;
}

function smoothAltitudes(points, win) {
    const half = Math.floor(win / 2);
    const n    = points.length;
    return points.map((p, i) => {
        const lo = Math.max(0, i - half);
        const hi = Math.min(n - 1, i + half);
        let sum  = 0;
        for (let j = lo; j <= hi; j++) sum += (points[j].alt ?? 0);
        return { ...p, alt: sum / (hi - lo + 1) };
    });
}

function classify(g, slopeUp, slopeRaide) {
    if (g >=  slopeRaide) return 'montée_raide';
    if (g >=  slopeUp)    return 'montée';
    if (g <= -slopeRaide) return 'descente_raide';
    if (g <= -slopeUp)    return 'descente';
    return 'plat';
}

function _dominantCat(a, b, cum) {
    const da = cum[a.end] - cum[a.start];
    const db = cum[b.end] - cum[b.start];
    return da >= db ? a.cat : b.cat;
}

// ─── Segmentation principale ──────────────────────────────────────────────────
function segmentTrack(points, thresholds = {}) {
    const { slopeUp, slopeRaide, minDist, smoothWin } = {
        ...DEFAULT_THRESHOLDS,
        ...thresholds,
    };

    if (points.length < 2) return [];

    const smoothed = smoothAltitudes(points, smoothWin);
    const cum      = buildCumDist(smoothed);
    const half     = Math.floor(smoothWin / 2);
    const n        = smoothed.length;

    const grades = smoothed.map((_, i) => {
        const lo = Math.max(0, i - half);
        const hi = Math.min(n - 1, i + half);
        const d  = cum[hi] - cum[lo];
        if (d < 1) return 0;
        return ((smoothed[hi].alt - smoothed[lo].alt) / d) * 100;
    });

    const cats = grades.map(g => classify(g, slopeUp, slopeRaide));

    // Regrouper points contigus de même catégorie
    const rawSegs = [];
    let start = 0;
    for (let i = 1; i <= n; i++) {
        if (i === n || cats[i] !== cats[start]) {
            rawSegs.push({ start, end: i - 1, cat: cats[start] });
            start = i;
        }
    }

    // Fusionner segments trop courts
    let segs    = rawSegs;
    let changed = true;
    while (changed) {
        changed = false;
        const next = [];
        for (let i = 0; i < segs.length; i++) {
            const seg  = segs[i];
            const dist = cum[seg.end] - cum[seg.start];

            if (dist >= minDist || segs.length === 1) {
                next.push(seg);
                continue;
            }

            const prevSeg = next.length > 0 ? next[next.length - 1] : null;
            const nextSeg = i + 1 < segs.length ? segs[i + 1] : null;

            if (!prevSeg && !nextSeg) { next.push(seg); continue; }

            let mergeWith;
            if (!prevSeg)                   mergeWith = 'next';
            else if (!nextSeg)              mergeWith = 'prev';
            else if (nextSeg.cat === seg.cat) mergeWith = 'next';
            else                            mergeWith = 'prev';

            if (mergeWith === 'prev') {
                next[next.length - 1] = {
                    ...prevSeg,
                    end: seg.end,
                    cat: _dominantCat(prevSeg, seg, cum),
                };
            } else {
                segs[i + 1] = {
                    ...nextSeg,
                    start: seg.start,
                    cat: _dominantCat(seg, nextSeg, cum),
                };
            }
            changed = true;
        }
        segs = next;
    }

    // Fusionner adjacents de même catégorie
    const merged = [{ ...segs[0] }];
    for (let i = 1; i < segs.length; i++) {
        const last = merged[merged.length - 1];
        if (segs[i].cat === last.cat) {
            last.end = segs[i].end;
        } else {
            merged.push({ ...segs[i] });
        }
    }

    // Recalculer catégorie sur pente nette réelle
    return merged.map((seg, idx) => {
        const d    = cum[seg.end] - cum[seg.start];
        const dalt = (points[seg.end].alt ?? 0) - (points[seg.start].alt ?? 0);
        const g    = d > 0 ? (dalt / d) * 100 : 0;
        const cat  = classify(g, slopeUp, slopeRaide);

        return {
            num:       idx + 1,
            start:     seg.start,
            end:       seg.end,
            cat,
            label:     CAT_LABELS[cat] ?? cat,
            icon:      CAT_ICONS[cat]  ?? '',
            dist_m:    Math.round(d),
            dist_km:   Math.round(d / 10) / 100,
            grade_avg: Math.round(g * 10) / 10,
            dalt:      Math.round(dalt),
            start_km:  Math.round(cum[seg.start] / 10) / 100,
            end_km:    Math.round(cum[seg.end]   / 10) / 100,
        };
    });
}

// ─── Métriques complètes ──────────────────────────────────────────────────────
function buildSegmentMetrics(points, segments) {
    const cum = buildCumDist(points);

    return segments.map(seg => {
        const pts = points.slice(seg.start, seg.end + 1);

        let dpos = 0, dneg = 0;
        for (let i = seg.start; i < seg.end; i++) {
            const dh = (points[i + 1].alt ?? 0) - (points[i].alt ?? 0);
            if (dh > 0) dpos += dh; else dneg -= dh;
        }

        const t0 = pts[0]?.t;
        const t1 = pts[pts.length - 1]?.t;
        let allure = null, gap = null, vam = null, duree_sec = null;

        if (t0 != null && t1 != null && t1 > t0 && seg.dist_m > 0) {
            duree_sec      = Math.round(t1 - t0);
            const spd      = seg.dist_m / (t1 - t0);
            const secPerKm = 1000 / spd;
            const gf       = gapFactor(seg.grade_avg);
            const gapSec   = secPerKm / gf;
            const fmt      = s => `${Math.floor(s / 60)}'${String(Math.round(s % 60)).padStart(2, '0')}"/km`;
            allure = fmt(secPerKm);
            gap    = fmt(gapSec);
            if (dpos > 0 && duree_sec > 0)
                vam = `${Math.round(dpos / (duree_sec / 3600))} m/h`;
        }

        const hrVals  = pts.filter(p => p.hr != null).map(p => p.hr);
        const hr_avg  = hrVals.length
            ? Math.round(hrVals.reduce((a, v) => a + v, 0) / hrVals.length)
            : null;
        const hr_zone = hr_avg != null && typeof getHRZone === 'function'
            ? getHRZone(hr_avg)
            : null;

        return {
            ...seg,
            start_idx: seg.start,
            end_idx:   seg.end,
            dpos: Math.round(dpos), dneg: Math.round(dneg),
            allure, gap, vam, hr_avg, hr_zone, duree_sec,
        };
    });
}

// ─── GAP ─────────────────────────────────────────────────────────────────────
function gapFactor(gradePct) {
    const g = Math.max(-0.45, Math.min(0.45, gradePct / 100));
    return (155.4*g**5 - 30.4*g**4 - 43.3*g**3 + 46.3*g**2 + 19.5*g + 3.6) / 3.6;
}

// ─── Recompute (appelé par les sliders) ──────────────────────────────────────
function recomputeSegments(data) {
    if (!data?.points?.length) return;

    const raw  = segmentTrack(data.points, _segThresholds);
    _segments  = buildSegmentMetrics(data.points, raw);

    renderSegments(_segments);
    drawSegmentedTrack('map-analyse', data.points, _segments);
    drawMainChart();

    const el = document.getElementById('segCount');
    if (el) {
        const n = _segments.length;
        el.textContent = `→ ${n} segment${n > 1 ? 's' : ''} détecté${n > 1 ? 's' : ''}`;
    }
}

// ─── Affichage ────────────────────────────────────────────────────────────────
function renderSegments(segments) {
    const container = document.getElementById('segmentsContainer');
    if (!container) return;

    if (!segments?.length) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state__icon">📊</div>
                <div class="empty-state__text">Aucun segment détecté</div>
            </div>`;
        return;
    }

    container.innerHTML = segments.map(seg => {
        const color  = CAT_COLORS[seg.cat] ?? '#999';
        const grade  = `${seg.grade_avg >= 0 ? '+' : ''}${seg.grade_avg}%`;
        const dposStr = seg.dpos > 0 ? `<span class="seg-meta--elev seg-meta--up">↑${seg.dpos}m</span>` : '';
        const dnegStr = seg.dneg > 0 ? `<span class="seg-meta--elev seg-meta--dn">↓${seg.dneg}m</span>` : '';
        const metaItems = [
            `<span>km ${seg.start_km} → ${seg.end_km}</span>`,
            dposStr, dnegStr,
            seg.allure  ? `<span>🏃 ${seg.allure}</span>`     : '',
            seg.gap     ? `<span>⚡ GAP ${seg.gap}</span>`    : '',
            seg.vam     ? `<span>↑ ${seg.vam}</span>`         : '',
            seg.hr_avg  ? `<span>♥ ${seg.hr_avg} bpm${seg.hr_zone ? ` <span class="seg-zone-badge" style="background:${seg.hr_zone.color}">${seg.hr_zone.name}</span>` : ''}</span>` : '',
        ].filter(Boolean).join('');

        return `
        <div class="seg-card" style="--cat-color:${color}" data-seg-num="${seg.num}">
            <div class="seg-card__accent"></div>
            <div class="seg-card__body">
                <div class="seg-card__top">
                    <span class="seg-card__num">${seg.num}</span>
                    <span class="seg-card__icon">${CAT_ICONS[seg.cat] ?? ''}</span>
                    <span class="seg-card__label">${CAT_LABELS[seg.cat] ?? seg.cat}</span>
                    <span class="seg-card__grade">${grade}</span>
                    <span class="seg-card__dist">${seg.dist_km} km</span>
                </div>
                <div class="seg-card__meta">${metaItems}</div>
            </div>
        </div>`;
    }).join('');

    container.querySelectorAll('.seg-card').forEach(item => {
        item.addEventListener('click', () => {
            document.querySelectorAll('.seg-card').forEach(el => el.classList.remove('seg-card--active'));
            item.classList.add('seg-card--active');
            _activeSegNum = parseInt(item.dataset.segNum);
            drawMainChart();
            if (_gpxData) drawSegmentedTrack('map-analyse', _gpxData.points, _segments);
        });
    });
}

// ─── Calibration sliders ──────────────────────────────────────────────────────
function initSegCalibration(data) {
    const countEl = document.getElementById('segCount');
    const updateCount = () => {
        if (!countEl) return;
        const n = _segments.length;
        countEl.textContent = `→ ${n} segment${n > 1 ? 's' : ''} détecté${n > 1 ? 's' : ''}`;
    };

    const defs = [
        { id: 'slopeUp',    key: 'slopeUp',    valId: 'slopeUpVal',    fmt: v => v + '%'  },
        { id: 'slopeRaide', key: 'slopeRaide',  valId: 'slopeRaideVal', fmt: v => v + '%'  },
        { id: 'minDistSeg', key: 'minDist',     valId: 'minDistVal',    fmt: v => v + ' m' },
        { id: 'smoothWin',  key: 'smoothWin',   valId: 'smoothWinVal',  fmt: v => v + ' m' },
    ];

    let timer = null;
    defs.forEach(({ id, key, valId, fmt }) => {
        const el = document.getElementById(id);
        const vl = document.getElementById(valId);
        if (!el || !vl) return;
        vl.textContent = fmt(_segThresholds[key] ?? DEFAULT_THRESHOLDS[key]);
        el.addEventListener('input', () => {
            _segThresholds[key] = parseFloat(el.value);
            vl.textContent = fmt(_segThresholds[key]);
            clearTimeout(timer);
            timer = setTimeout(() => recomputeSegments(data), 350);
        });
    });

    updateCount();
}
