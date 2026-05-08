'use strict';

// ─── Constantes séries ────────────────────────────────────────────────────────
function _fmtPaceAxis(v) {
    if (!v || v <= 0) return '—';
    const m = Math.floor(v);
    const s = Math.round((v - m) * 60);
    return `${m}'${String(s).padStart(2, '0')}`;
}

const SERIES_DEF = [
    { key: 'alt',   label: 'Altitude', unit: 'm',      color: '#4a9eff' },
    { key: 'grade', label: 'Pente',    unit: '%',       color: '#ff8800' },
    { key: 'hr',    label: 'FC',       unit: 'bpm',     color: '#ff2244' },
    { key: 'speed', label: 'Allure',   unit: 'min/km',  color: '#00cc66',
      transform: v => v > 0 ? 60 / v : 0, fmtY: _fmtPaceAxis, clipPct: 0.98 },
    { key: 'gap',   label: 'GAP',      unit: 'min/km',  color: '#aa44ff',
      transform: v => v > 0 ? 60 / v : 0, fmtY: _fmtPaceAxis, clipPct: 0.98 },
    { key: 'vam',   label: 'VAM',      unit: 'm/h',     color: '#ff6b6b' },
    { key: 'cad',   label: 'Cadence',  unit: 'spm',     color: '#20b2aa' },
];

let chartData    = null;
let activeSeries = new Set(['alt']);

// Paddings partagés entre drawMainChart et les handlers d'interaction
const CHART_PAD = { L: 52, R: 16, T: 16, B: 32 };

// Fills semi-transparents par catégorie de pente
const SEG_FILL_COLORS = {
    'montée_raide':   'rgba(220, 38,  60, 0.20)',
    'montée':         'rgba(234,115,   0, 0.20)',
    'plat':           'rgba( 59,130, 246, 0.15)',
    'descente':       'rgba(  5,150,  70, 0.20)',
    'descente_raide': 'rgba(139, 92, 246, 0.20)',
};

function resetCharts() {
    chartData    = null;
    activeSeries = new Set(['alt']);
    const toggles = document.getElementById('seriesToggles');
    if (toggles) toggles.innerHTML = '';
    const canvas = document.getElementById('mainChart');
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

// gradeColor : utilise CAT_COLORS de segments.js (chargé avant)
function gradeColor(grade) {
    if (grade >=  8) return CAT_COLORS['montée_raide'];
    if (grade >=  3) return CAT_COLORS['montée'];
    if (grade > -3)  return CAT_COLORS['plat'];
    if (grade > -8)  return CAT_COLORS['descente'];
    return CAT_COLORS['descente_raide'];
}

// ─── Interaction canvas : hover + click sur les segments ─────────────────────
function _segAtX(canvas, xClick) {
    if (!chartData?.dist?.length || !_segments?.length) return null;
    const W  = canvas.width;
    const pw = W - CHART_PAD.L - CHART_PAD.R;
    if (xClick < CHART_PAD.L || xClick > CHART_PAD.L + pw) return null;
    const dist = chartData.dist;
    const n    = dist.length;
    const idx  = Math.round((xClick - CHART_PAD.L) / pw * (n - 1));
    const km   = dist[Math.max(0, Math.min(n - 1, idx))];
    return _segments.find(s => km >= s.start_km && km <= s.end_km) ?? null;
}

let _chartTooltip = null;
function _getTooltip() {
    if (!_chartTooltip) {
        _chartTooltip = document.createElement('div');
        _chartTooltip.className = 'chart-tooltip';
        document.body.appendChild(_chartTooltip);
    }
    return _chartTooltip;
}

function initChartInteraction() {
    const canvas = document.getElementById('mainChart');
    if (!canvas || canvas._interactInit) return;
    canvas._interactInit = true;

    const tooltip = _getTooltip();

    canvas.addEventListener('mousemove', e => {
        const rect = canvas.getBoundingClientRect();
        // Ratio DPI : canvas.width est en pixels physiques, rect.width en CSS pixels
        const scaleX = canvas.width / rect.width;
        const xClick = (e.clientX - rect.left) * scaleX;
        const seg = _segAtX(canvas, xClick);
        canvas.style.cursor = seg ? 'pointer' : 'default';

        if (seg) {
            const grade = `${seg.grade_avg >= 0 ? '+' : ''}${seg.grade_avg}%`;
            tooltip.innerHTML =
                `<span style="color:${CAT_COLORS[seg.cat] ?? '#999'}">${seg.icon ?? ''} ${seg.label}</span>` +
                ` <span class="ctt-grade">${grade}</span>` +
                ` · ${seg.dist_km} km` +
                (seg.allure ? ` · ${seg.allure}` : '');
            tooltip.style.display = 'block';
            tooltip.style.left = (e.clientX + 12) + 'px';
            tooltip.style.top  = (e.clientY - 28) + 'px';
        } else {
            tooltip.style.display = 'none';
        }
    });

    canvas.addEventListener('mouseleave', () => {
        canvas.style.cursor = 'default';
        _getTooltip().style.display = 'none';
    });

    canvas.addEventListener('click', e => {
        const rect   = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const xClick = (e.clientX - rect.left) * scaleX;
        const seg = _segAtX(canvas, xClick);
        if (seg && typeof activateSegment === 'function') {
            activateSegment(seg.num, 'chart');
        }
    });
}

// ─── Rendu des toggles + dessin initial ──────────────────────────────────────
function renderCharts(chart) {
    chartData = chart;
    const toggles = document.getElementById('seriesToggles');
    if (!toggles) return;
    toggles.innerHTML = '';

    SERIES_DEF.forEach(def => {
        if (!chart[def.key] || chart[def.key].length < 2) return;
        const btn = document.createElement('button');
        btn.className = 'serie-btn' + (activeSeries.has(def.key) ? ' active' : '');
        btn.style.setProperty('--c', def.color);
        btn.innerHTML = `<span class="swatch"></span>${def.label} <small style="color:var(--text-muted)">${def.unit}</small>`;
        btn.addEventListener('click', () => {
            if (activeSeries.has(def.key)) {
                if (activeSeries.size === 1) return;
                activeSeries.delete(def.key);
                btn.classList.remove('active');
            } else {
                activeSeries.add(def.key);
                btn.classList.add('active');
            }
            drawMainChart();
        });
        toggles.appendChild(btn);
    });

    drawMainChart();
    initChartInteraction();
}

// ─── Dessin principal canvas ──────────────────────────────────────────────────
function drawMainChart() {
    if (!chartData) return;
    const canvas = document.getElementById('mainChart');
    if (!canvas) return;

    const W = canvas.parentElement.clientWidth || 800;
    const H = 260;
    canvas.width  = W;
    canvas.height = H;
    canvas.style.height = H + 'px';

    const ctx  = canvas.getContext('2d');
    const dist = chartData.dist;
    if (!dist || dist.length < 2) return;

    const padL = CHART_PAD.L, padR = CHART_PAD.R, padT = CHART_PAD.T, padB = CHART_PAD.B;
    const pw   = W - padL - padR;
    const ph   = H - padT - padB;

    // Couleurs thème
    const isDark    = document.documentElement.getAttribute('data-theme') === 'dark';
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)';
    const textColor = isDark ? '#aaa' : '#666';

    ctx.clearRect(0, 0, W, H);

    // Grille horizontale
    ctx.strokeStyle = gridColor;
    ctx.lineWidth   = 1;
    for (let i = 0; i <= 4; i++) {
        const y = padT + (i / 4) * ph;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + pw, y);
        ctx.stroke();
    }

    // ── Fills colorés par segment (sous la courbe d'altitude) ────────────────
    if (activeSeries.has('alt') && chartData.alt?.length > 1 && _segments?.length) {
        const altVals  = chartData.alt;
        const distVals = chartData.dist;
        const n        = altVals.length;
        const altMin   = Math.min(...altVals);
        const altMax   = Math.max(...altVals);
        const altSpan  = altMax - altMin || 1;

        _segments.forEach(seg => {
            const fill = SEG_FILL_COLORS[seg.cat];
            if (!fill) return;

            // Trouver les indices correspondant au km de début/fin du segment
            let iStart = 0, iEnd = n - 1;
            for (let i = 0; i < n; i++) {
                if (distVals[i] <= seg.start_km) iStart = i;
                if (distVals[i] <= seg.end_km)   iEnd   = i;
            }
            if (iEnd <= iStart) return;

            ctx.beginPath();
            ctx.fillStyle = fill;
            const xS = padL + (iStart / (n - 1)) * pw;
            ctx.moveTo(xS, padT + ph);
            for (let i = iStart; i <= iEnd; i++) {
                const x = padL + (i / (n - 1)) * pw;
                const y = padT + (1 - (altVals[i] - altMin) / altSpan) * ph;
                ctx.lineTo(x, y);
            }
            ctx.lineTo(padL + (iEnd / (n - 1)) * pw, padT + ph);
            ctx.closePath();
            ctx.fill();
        });
    }

    // ── Séries actives ────────────────────────────────────────────────────────
    const activeDefs = SERIES_DEF.filter(d => activeSeries.has(d.key) && chartData[d.key]?.length > 1);

    activeDefs.forEach((def, di) => {
        const raw = chartData[def.key];
        let vals  = def.transform ? raw.map(def.transform) : raw;

        // Clip extreme outliers (e.g. GPS stops causing pace spikes)
        if (def.clipPct) {
            const pos    = vals.filter(v => v > 0).sort((a, b) => a - b);
            if (pos.length > 0) {
                const cap = pos[Math.floor(pos.length * def.clipPct)] ?? pos[pos.length - 1];
                vals = vals.map(v => Math.min(v, cap));
            }
        }

        const min  = Math.min(...vals);
        const max  = Math.max(...vals);
        const span = max - min || 1;

        // Axe Y (première série uniquement)
        if (di === 0) {
            ctx.fillStyle  = textColor;
            ctx.font       = '10px JetBrains Mono, monospace';
            ctx.textAlign  = 'right';
            for (let i = 0; i <= 4; i++) {
                const v     = max - (i / 4) * span;
                const y     = padT + (i / 4) * ph;
                const label = def.fmtY ? def.fmtY(v) : Math.round(v);
                ctx.fillText(label, padL - 6, y + 4);
            }
        }

        // Ligne
        ctx.beginPath();
        ctx.strokeStyle = def.color;
        ctx.lineWidth   = 1.8;
        ctx.lineJoin    = 'round';

        vals.forEach((v, i) => {
            const x = padL + (i / (vals.length - 1)) * pw;
            const y = padT + (1 - (v - min) / span) * ph;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();
    });

    // ── Axe X (distance) ──────────────────────────────────────────────────────
    ctx.strokeStyle = gridColor;
    ctx.lineWidth   = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + ph);
    ctx.lineTo(padL + pw, padT + ph);
    ctx.stroke();

    ctx.font      = '10px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = textColor;
    for (let i = 0; i <= 5; i++) {
        const idx = Math.round((i / 5) * (dist.length - 1));
        const x   = padL + (idx / (dist.length - 1)) * pw;
        ctx.fillText(dist[idx] + ' km', x, H - 8);
    }

    // ── Surbrillance segment actif ─────────────────────────────────────────────
    if (_activeSegNum != null) {
        const seg = _segments.find(s => s.num === _activeSegNum);
        if (seg && seg.start_km != null && seg.end_km != null) {
            // Même logique que les fills : position par indice tableau
            const nd = dist.length;
            let iHS = 0, iHE = nd - 1;
            for (let i = 0; i < nd; i++) {
                if (dist[i] <= seg.start_km) iHS = i;
                if (dist[i] <= seg.end_km)   iHE = i;
            }
            const xStart = padL + (iHS / (nd - 1)) * pw;
            const xEnd   = padL + (iHE / (nd - 1)) * pw;

            // Fond semi-transparent
            ctx.fillStyle = 'rgba(255,221,0,0.13)';
            ctx.fillRect(xStart, padT, xEnd - xStart, ph);

            // Bordures pointillées
            ctx.save();
            ctx.strokeStyle = '#ffdd00';
            ctx.lineWidth   = 1.5;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(xStart, padT); ctx.lineTo(xStart, padT + ph);
            ctx.moveTo(xEnd,   padT); ctx.lineTo(xEnd,   padT + ph);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();

            // Label segment
            const segColor = gradeColor(seg.grade_avg);
            ctx.save();
            ctx.font      = 'bold 11px JetBrains Mono, monospace';
            ctx.fillStyle = segColor;
            ctx.textAlign = 'center';
            const cx = (xStart + xEnd) / 2;
            ctx.fillText(`${seg.icon} ${seg.label}`, cx, padT + 14);
            ctx.font      = '10px JetBrains Mono, monospace';
            ctx.fillStyle = textColor;
            ctx.fillText(`${seg.dist_km} km · ${seg.grade_avg > 0 ? '+' : ''}${seg.grade_avg}%`, cx, padT + 28);
            ctx.restore();
        }
    }

    // ── Légende des séries ────────────────────────────────────────────────────
    if (activeDefs.length > 1) {
        ctx.font      = '10px JetBrains Mono, monospace';
        ctx.textAlign = 'left';
        activeDefs.forEach((def, i) => {
            const x = padL + 8 + i * 100;
            const y = padT + 12;
            ctx.fillStyle = def.color;
            ctx.fillRect(x, y - 6, 16, 3);
            ctx.fillStyle = textColor;
            ctx.fillText(def.label, x + 20, y);
        });
    }
}