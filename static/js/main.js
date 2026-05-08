'use strict';

// ─── État global ──────────────────────────────────────────────────────────────
let _gpxData        = null;
let _maps           = {};
let _tileLayers     = {};
let _analyseInited  = false;
let _segments       = [];
let _segThresholds  = { slopeUp: 5, slopeRaide: 15, minDist: 200, smoothWin: 100 };
let _trackLayer     = null;
let _segPolylines   = {};
let _activeSegNum   = null;
let _pendingPhase   = 'analyse';

// ─── Thème ────────────────────────────────────────────────────────────────────
const html     = document.documentElement;
const themeBtn = document.getElementById('themeBtn');
html.setAttribute('data-theme', localStorage.getItem('theme') || 'light');

themeBtn?.addEventListener('click', () => {
    const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    localStorage.setItem('theme', next);
    if (_gpxData) drawMainChart();
});

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const fileInput  = document.getElementById('fileInput');
const fileNameEl = document.getElementById('fileName');
const btnAnalyse = document.getElementById('btnAnalyse');

// ─── Drag & Drop ──────────────────────────────────────────────────────────────
const dropZone = document.getElementById('dropZone');

dropZone?.addEventListener('dragover', e => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
});
dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone?.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const f = e.dataTransfer.files[0];
    if (f) setFile(f);
});
dropZone?.addEventListener('click', () => fileInput.click());
dropZone?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') fileInput.click();
});
fileInput?.addEventListener('change', () => {
    if (fileInput.files[0]) setFile(fileInput.files[0]);
});

function setFile(f) {
    if (_gpxData || _analyseInited) resetApp({ keepPhase: true });
    fileNameEl.textContent = f.name;
    btnAnalyse.disabled    = false;
    const dt = new DataTransfer();
    dt.items.add(f);
    fileInput.files = dt.files;
}

// ─── Navigation phases ────────────────────────────────────────────────────────
function showPhase(name) {
    document.getElementById('phase-analyse')?.classList.toggle('active', name === 'analyse');

    if (name === 'analyse' && _gpxData) {
        renderAnalysePhase(_gpxData);
        setTimeout(() => {
            if (!_maps['map-analyse']) {
                initLeafletMap('map-analyse', _gpxData.points);
                drawSegmentedTrack('map-analyse', _gpxData.points, _segments);
            } else {
                _maps['map-analyse'].invalidateSize();
            }
        }, 50);
    }
}

function resetApp(opts = {}) {
    _gpxData        = null;
    _analyseInited  = false;
    _segments       = [];
    _trackLayer     = null;
    _segPolylines   = {};
    _activeSegNum   = null;
    resetCharts();
    Object.entries(_maps).forEach(([id, map]) => {
        map.remove();
        delete _maps[id];
        delete _tileLayers[id];
    });
    document.getElementById('statsGrid').innerHTML        = '';
    document.getElementById('hrSection').style.display   = 'none';
    document.getElementById('segmentsContainer').innerHTML = '';
    fileInput.value         = '';
    fileNameEl.textContent  = 'Aucun fichier sélectionné';
    btnAnalyse.disabled     = true;
    if (!opts.keepPhase) showPhase('upload');
}

// ─── Rendu phase analyse ──────────────────────────────────────────────────────
function renderAnalysePhase(data) {
    if (_analyseInited) return;
    _analyseInited = true;

    // Stats globales
    renderGlobalStats(data);

    // Fréquence cardiaque
    if (data.has_hr) {
        document.getElementById('hrSection').style.display = 'block';
        renderHRStats(data);
    }

    // Graphiques — renderCharts peuple chartData, drawMainChart le consomme
    renderCharts(data.chart);

    // Calibration sliders
    initSegCalibration(data);

    // Segments
    renderSegments(_segments);
}

// ─── Stats globales ───────────────────────────────────────────────────────────
function renderGlobalStats(data) {
    let rows = `
        <div class="stat-box">
            <div class="stat-box__val">${fmtDist(data.distance_km * 1000)}</div>
            <div class="stat-box__lbl">Distance</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${fmtElev(data.denivele_pos || 0)}</div>
            <div class="stat-box__lbl">D+</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${fmtElev(data.denivele_neg || 0)}</div>
            <div class="stat-box__lbl">D-</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${fmtElev(data.alt_min || 0)} / ${fmtElev(data.alt_max || 0)}</div>
            <div class="stat-box__lbl">Alt min / max</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${data.effort_km || '—'} km</div>
            <div class="stat-box__lbl">Km-effort</div>
        </div>
    `;

    if (data.has_time) {
        // GAP moyen (à partir des données du graphique)
        const gapArr    = (data.chart?.gap ?? []).filter(v => v > 0);
        const gapAvgKmh = gapArr.length ? gapArr.reduce((a, b) => a + b, 0) / gapArr.length : 0;
        const gapAvgStr = gapAvgKmh > 0 ? fmtPace(3600 / gapAvgKmh) : '—';

        // VAM total
        const vamTotal = (data.duree_sec > 0 && data.denivele_pos > 0)
            ? Math.round(data.denivele_pos / data.duree_sec * 3600) + ' m/h'
            : '—';

        // VAM en montée (depuis les segments déjà chargés)
        let vamMontee = '—';
        if (_segments?.length) {
            let dposSum = 0, dtSum = 0;
            for (const seg of _segments) {
                if (['montée', 'montée_raide'].includes(seg.cat) && seg.duree_sec > 0 && seg.dpos > 0) {
                    dposSum += seg.dpos;
                    dtSum   += seg.duree_sec;
                }
            }
            if (dtSum > 0) vamMontee = Math.round(dposSum / dtSum * 3600) + ' m/h';
        }

        rows += `
        <div class="stat-box">
            <div class="stat-box__val">${fmtTime(data.duree_sec || 0)}</div>
            <div class="stat-box__lbl">Durée</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${data.allure || '—'}</div>
            <div class="stat-box__lbl">Allure moy</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${gapAvgStr}</div>
            <div class="stat-box__lbl">GAP moyen</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${vamTotal}</div>
            <div class="stat-box__lbl">VAM totale</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${vamMontee}</div>
            <div class="stat-box__lbl">VAM montée</div>
        </div>
        `;
    }
    document.getElementById('statsGrid').innerHTML = rows;
}

// ─── Stats fréquence cardiaque ────────────────────────────────────────────────
function renderHRStats(data) {
    const s = data.hr_stats || {};
    document.getElementById('hrGrid').innerHTML = `
        <div class="stat-box">
            <div class="stat-box__val">${s.avg || '—'}</div>
            <div class="stat-box__lbl">FC moyenne</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${s.max || '—'}</div>
            <div class="stat-box__lbl">FC max</div>
        </div>
        <div class="stat-box">
            <div class="stat-box__val">${s.min || '—'}</div>
            <div class="stat-box__lbl">FC min</div>
        </div>
    `;
    renderHRZones(data);

    // Recalcul en temps réel quand l'utilisateur change ses FC perso
    ['fcRepos', 'fcMax'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.removeEventListener('input', el._hrHandler);
        el._hrHandler = () => renderHRZones(data);
        el.addEventListener('input', el._hrHandler);
    });
}

const HR_ZONES = [
    { name: 'Z1 · Récupération', pct: [50,  60], color: '#4a9eff' },
    { name: 'Z2 · Endurance',    pct: [60,  70], color: '#00cc66' },
    { name: 'Z3 · Tempo',        pct: [70,  80], color: '#ffdd00' },
    { name: 'Z4 · Seuil',        pct: [80,  90], color: '#ff8800' },
    { name: 'Z5 · Maximum',      pct: [90, 100], color: '#ff2244' },
];

function getHRZone(hr) {
    const fcRepos = parseInt(document.getElementById('fcRepos')?.value) || 60;
    const fcMax   = parseInt(document.getElementById('fcMax')?.value)   || 190;
    const range   = fcMax - fcRepos;
    const rel     = range > 0 ? (hr - fcRepos) / range * 100 : 0;
    return HR_ZONES.find(z => rel < z.pct[1]) ?? HR_ZONES[HR_ZONES.length - 1];
}

function renderHRZones(data) {
    const fcRepos = parseInt(document.getElementById('fcRepos')?.value) || 60;
    const fcMax   = parseInt(document.getElementById('fcMax')?.value)   || 190;
    const range   = fcMax - fcRepos;

    // Pondération par le temps (via les timestamps) — fallback comptage de points
    const pts = data.points.filter(p => p.hr != null);
    const zoneDurations = new Array(HR_ZONES.length).fill(0);
    let totalDuration = 0;

    for (let i = 1; i < pts.length; i++) {
        const dt = (pts[i].t != null && pts[i - 1].t != null) ? pts[i].t - pts[i - 1].t : 1;
        if (dt <= 0 || dt > 300) continue; // ignorer les sauts > 5 min
        const hr  = pts[i].hr;
        const rel = range > 0 ? (hr - fcRepos) / range * 100 : 0;
        let zi    = HR_ZONES.findIndex(z => rel < z.pct[1]);
        if (zi < 0) zi = HR_ZONES.length - 1;
        zoneDurations[zi] += dt;
        totalDuration     += dt;
    }

    // Si aucune donnée temporelle, compter les points
    if (totalDuration === 0) {
        pts.forEach(p => {
            const rel = range > 0 ? (p.hr - fcRepos) / range * 100 : 0;
            let zi    = HR_ZONES.findIndex(z => rel < z.pct[1]);
            if (zi < 0) zi = HR_ZONES.length - 1;
            zoneDurations[zi]++;
            totalDuration++;
        });
    }

    document.getElementById('hrZonesContainer').innerHTML = HR_ZONES.map((zone, zi) => {
        const minBpm  = Math.round(fcRepos + range * zone.pct[0] / 100);
        const maxBpm  = Math.round(fcRepos + range * zone.pct[1] / 100);
        const timePct = totalDuration > 0 ? Math.round(zoneDurations[zi] / totalDuration * 100) : 0;
        const dur     = zoneDurations[zi] > 1 ? fmtTime(Math.round(zoneDurations[zi])) : '';
        return `
        <div class="hr-zone">
            <div class="hr-zone__header">
                <span class="hr-zone__dot" style="background:${zone.color}"></span>
                <span class="hr-zone__name">${zone.name}</span>
                <span class="hr-zone__range">${minBpm}–${maxBpm} bpm</span>
                <span class="hr-zone__dur">${dur}</span>
                <span class="hr-zone__pct">${timePct}%</span>
            </div>
            <div class="hr-zone__track">
                <div class="hr-zone__bar" style="width:${timePct}%;background:${zone.color}"></div>
            </div>
        </div>`;
    }).join('');

    drawHRDonut(zoneDurations, totalDuration);
}

function drawHRDonut(zoneDurations, totalDuration) {
    const el = document.getElementById('hrDonut');
    if (!el) return;
    if (totalDuration === 0) { el.innerHTML = ''; return; }

    const S = 160, cx = 80, cy = 80, R = 68, r = 38;
    let a = -Math.PI / 2;
    let paths = '';

    HR_ZONES.forEach((zone, zi) => {
        const frac = zoneDurations[zi] / totalDuration;
        if (frac <= 0.001) return;
        const sweep = frac * 2 * Math.PI;
        const large = sweep > Math.PI ? 1 : 0;
        const x1 = cx + R * Math.cos(a),          y1 = cy + R * Math.sin(a);
        const x2 = cx + R * Math.cos(a + sweep),   y2 = cy + R * Math.sin(a + sweep);
        const x3 = cx + r * Math.cos(a + sweep),   y3 = cy + r * Math.sin(a + sweep);
        const x4 = cx + r * Math.cos(a),            y4 = cy + r * Math.sin(a);
        paths += `<path d="M${x1} ${y1} A${R} ${R} 0 ${large} 1 ${x2} ${y2} L${x3} ${y3} A${r} ${r} 0 ${large} 0 ${x4} ${y4}Z" fill="${zone.color}"/>`;
        a += sweep;
    });

    el.innerHTML = `<svg viewBox="0 0 ${S} ${S}" width="${S}" height="${S}" style="display:block">
        ${paths}
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--surface)"/>
        <text x="${cx}" y="${cy - 7}" text-anchor="middle" dominant-baseline="middle"
              font-family="JetBrains Mono,monospace" font-size="13" font-weight="700"
              fill="var(--text)">FC</text>
        <text x="${cx}" y="${cy + 9}" text-anchor="middle" dominant-baseline="middle"
              font-family="JetBrains Mono,monospace" font-size="9"
              fill="var(--text-muted)">zones</text>
    </svg>`;
}

// ─── Upload ───────────────────────────────────────────────────────────────────
btnAnalyse?.addEventListener('click', () => {
    _pendingPhase = 'analyse';
    if (_gpxData) { showPhase('analyse'); return; }
    doUpload();
});

async function doUpload() {
    if (!fileInput.files[0]) return;
    setLoading(true);
    try {
        const fd = new FormData();
        fd.append('fichier_gpx', fileInput.files[0]);
        const res  = await fetch('/upload', { method: 'POST', body: fd });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.erreur) throw new Error(data.erreur);
        _gpxData        = data;
        _segments       = data.segments;
        showPhase(_pendingPhase);
    } catch (err) {
        showToast(err.message);
    } finally {
        setLoading(false);
    }
}

function setLoading(on) {
    document.getElementById('loading')?.classList.toggle('active', on);
    btnAnalyse.disabled = on || !fileInput.files[0];
}

// ─── Resize ───────────────────────────────────────────────────────────────────
let resizeTimer;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (_gpxData) drawMainChart();
        Object.values(_maps).forEach(map => map.invalidateSize());
    }, 200);
});

// ─── Utilitaires ──────────────────────────────────────────────────────────────
function fmtTime(sec) {
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h${String(m).padStart(2, '0')}'${String(s).padStart(2, '0')}"`;
    return `${m}'${String(s).padStart(2, '0')}"`;
}

function fmtPace(secPerKm) {
    const m = Math.floor(secPerKm / 60);
    const s = Math.round(secPerKm % 60);
    return `${m}'${String(s).padStart(2, '0')}"/km`;
}

function esc(str) {
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function showToast(msg) {
    let toast = document.getElementById('_toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id        = '_toast';
        toast.className = 'toast';
        document.body.appendChild(toast);
    }
    toast.textContent   = '⚠ ' + msg;
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 4000);
}

// ─── Utilitaires formatage ────────────────────────────────────────────────────
function fmtDist(m) {
    if (m >= 1000) return `${Math.round(m / 100) / 10} km`;
    return `${Math.round(m)} m`;
}

function fmtElev(m) {
    return `${Math.round(m)} m`;
}
