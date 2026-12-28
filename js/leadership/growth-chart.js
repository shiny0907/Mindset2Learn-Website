// Dashboard graph: tutors (orange) and clients (blue) over time.
// Plain SVG, no chart library. Smooth lines that never bulge past the real
// numbers (monotone curve), a light fill under each, and a hover readout.
//
// Usage:  const chart = M2L_GROWTH.mount(element, rows);  chart.setRange(91);
//         rows = [{ day: '2026-12-14', tutors: 39, clients: 41 }, …] oldest first
(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const SERIES = [
    { key: 'tutors', label: 'Active tutors', color: 'var(--orange)' },
    { key: 'clients', label: 'Clients', color: 'var(--chart-blue)' },
  ];
  const PAD = { top: 12, right: 12, bottom: 28, left: 34 };
  const DAY_MS = 864e5;

  const svgEl = (tag, attrs = {}) => {
    const node = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    return node;
  };
  const toTime = (day) => new Date(`${day}T12:00:00`).getTime();

  // Round numbers for the left axis. Like a stock chart, the scale zooms in on
  // where the numbers actually move (with some room above and below).
  function niceTicks(lo, hi) {
    const spread = Math.max(hi - lo, 4);
    let min = Math.max(0, lo - spread * 0.35);
    const max = hi + spread * 0.25;
    const raw = (max - min) / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw);
    min = Math.floor(min / step) * step;
    const ticks = [];
    for (let v = min; v <= max + step - 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    return ticks;
  }

  // Every real day is drawn. Only when there are more days than the line can
  // show (more than one per ~4px, e.g. years of daily counts) is it thinned out;
  // each kept point is still a real day, and the newest day is always kept.
  function thin(rows, width) {
    const most = Math.max(2, Math.floor(width / 4));
    if (rows.length <= most) return rows;
    const size = Math.ceil(rows.length / most);
    const out = [];
    for (let i = rows.length - 1; i >= 0; i -= size) out.unshift(rows[i]);
    return out;
  }

  // Smooth path through the points without overshooting (Fritsch–Carlson)
  function smoothPath(pts) {
    if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
    const n = pts.length;
    const dx = [], slope = [], tan = [];
    for (let i = 0; i < n - 1; i++) {
      dx[i] = pts[i + 1][0] - pts[i][0];
      slope[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1);
    }
    tan[0] = slope[0];
    tan[n - 1] = slope[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (slope[i - 1] * slope[i] <= 0) tan[i] = 0;
      else {
        const w1 = 2 * dx[i] + dx[i - 1];
        const w2 = dx[i] + 2 * dx[i - 1];
        tan[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
      }
    }
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      d += ` C${pts[i][0] + h},${pts[i][1] + h * tan[i]} ${pts[i + 1][0] - h},${pts[i + 1][1] - h * tan[i + 1]} ${pts[i + 1][0]},${pts[i + 1][1]}`;
    }
    return d;
  }

  const fmtDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const fmtMonth = new Intl.DateTimeFormat('en-US', { month: 'short' });
  const fmtMonthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });
  const fmtYear = new Intl.DateTimeFormat('en-US', { year: 'numeric' });
  const fmtFull = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

  // Dates along the bottom: about one every 110px, on clean boundaries
  function timeTicks(t0, t1, width) {
    const span = t1 - t0;
    const want = Math.max(2, Math.floor(width / 110));
    const out = [];
    if (span <= 45 * DAY_MS) {
      const stepDays = Math.max(1, Math.ceil(span / DAY_MS / want));
      for (let t = t0; t <= t1 + 1; t += stepDays * DAY_MS) out.push({ t, text: fmtDay.format(t) });
      return out;
    }
    const d0 = new Date(t0);
    const months = (new Date(t1).getFullYear() - d0.getFullYear()) * 12 + new Date(t1).getMonth() - d0.getMonth();
    if (months <= 30) {
      const step = [1, 2, 3, 6, 12].find((s) => months / s <= want) || 12;
      const d = new Date(d0.getFullYear(), d0.getMonth() + 1, 1, 12);
      for (; d.getTime() <= t1; d.setMonth(d.getMonth() + step)) {
        out.push({ t: d.getTime(), text: d.getMonth() === 0 || months > 12 ? fmtMonthYear.format(d) : fmtMonth.format(d) });
      }
      return out;
    }
    const d = new Date(d0.getFullYear() + 1, 0, 1, 12);
    const years = Math.ceil(months / 12);
    const step = Math.max(1, Math.ceil(years / want));
    for (; d.getTime() <= t1; d.setFullYear(d.getFullYear() + step)) out.push({ t: d.getTime(), text: fmtYear.format(d) });
    return out;
  }

  function mount(host, allRows) {
    const rows = allRows.map((r) => ({ ...r, t: toTime(r.day) }));
    let shown = rows;
    let points = rows; // what's drawn: shown, thinned out to fit the width
    let active = -1;

    host.classList.add('m2l-chart');
    const svg = svgEl('svg', { class: 'm2l-chart-svg', role: 'img' });
    const tip = document.createElement('div');
    tip.className = 'm2l-chart-tip';
    tip.hidden = true;
    host.tabIndex = 0;
    host.setAttribute('aria-label', 'Active tutors and clients over time. Use the left and right arrow keys to read each day.');
    host.replaceChildren(svg, tip);

    let geo = null; // positions from the last draw, for hovering

    function draw() {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.setAttribute('width', w);
      svg.setAttribute('height', h);
      svg.replaceChildren();

      const x0 = PAD.left;
      const x1 = w - PAD.right;
      const y0 = h - PAD.bottom;
      const y1 = PAD.top;
      points = thin(shown, x1 - x0);
      const values = shown.flatMap((r) => [r.tutors, r.clients]);
      const ticks = niceTicks(Math.min(...values), Math.max(...values));
      const bottom = ticks[0];
      const top = ticks[ticks.length - 1];
      const t0 = points[0].t;
      const t1 = shown[shown.length - 1].t;
      const sx = (t) => (t1 === t0 ? (x0 + x1) / 2 : x0 + ((t - t0) / (t1 - t0)) * (x1 - x0));
      const sy = (v) => y0 - ((v - bottom) / (top - bottom)) * (y0 - y1);

      // Gradients for the soft fill under each line
      const defs = svgEl('defs');
      SERIES.forEach((s) => {
        const g = svgEl('linearGradient', { id: `m2l-fill-${s.key}`, x1: 0, y1: 0, x2: 0, y2: 1 });
        g.append(
          // (style, not attributes: CSS colors like var(--orange) only work in style)
          svgEl('stop', { offset: '0%', style: `stop-color:${s.color};stop-opacity:0.1` }),
          svgEl('stop', { offset: '100%', style: `stop-color:${s.color};stop-opacity:0` }),
        );
        defs.append(g);
      });
      svg.append(defs);

      // Horizontal grid + numbers on the left
      const grid = svgEl('g', { class: 'm2l-chart-grid' });
      ticks.forEach((v) => {
        const y = Math.round(sy(v)) + 0.5;
        grid.append(svgEl('line', { x1: x0, x2: x1, y1: y, y2: y }));
        const label = svgEl('text', { x: x0 - 8, y, 'text-anchor': 'end', 'dominant-baseline': 'middle' });
        label.textContent = v;
        grid.append(label);
      });
      // Dates along the bottom
      timeTicks(t0, t1, x1 - x0).forEach(({ t, text }) => {
        const x = sx(t);
        if (x < x0 - 1 || x > x1 + 1) return;
        const label = svgEl('text', { x, y: h - 8, 'text-anchor': 'middle' });
        label.textContent = text;
        grid.append(label);
      });
      if (t1 === t0) {
        const label = svgEl('text', { x: sx(t0), y: h - 8, 'text-anchor': 'middle' });
        label.textContent = fmtDay.format(t0);
        grid.append(label);
      }
      svg.append(grid);

      // Fills first, then lines on top (clients under tutors)
      const paths = [...SERIES].reverse().map((s) => {
        const pts = points.map((r) => [sx(r.t), sy(r[s.key])]);
        const line = smoothPath(pts);
        return { s, pts, line };
      });
      paths.forEach(({ s, pts, line }) => {
        if (pts.length > 1) {
          svg.append(svgEl('path', {
            d: `${line} L${pts[pts.length - 1][0]},${y0} L${pts[0][0]},${y0} Z`,
            fill: `url(#m2l-fill-${s.key})`,
          }));
        }
      });
      paths.forEach(({ s, pts, line }) => {
        svg.append(svgEl('path', { d: line, class: 'm2l-chart-line', style: `stroke:${s.color}` }));
        if (pts.length === 1) svg.append(svgEl('circle', { cx: pts[0][0], cy: pts[0][1], r: 4, style: `fill:${s.color}` }));
      });

      // Hover marks (moved around in showActive)
      const guide = svgEl('line', { class: 'm2l-chart-guide', y1: y1, y2: y0 });
      const dots = SERIES.map((s) => svgEl('circle', { class: 'm2l-chart-dot', r: 4.5, style: `fill:${s.color}` }));
      svg.append(guide, ...dots);

      geo = { sx, sy, x0, x1, guide, dots };
      const last = shown[shown.length - 1];
      svg.setAttribute('aria-label', `On ${fmtFull.format(last.t)}: ${last.tutors} active tutors and ${last.clients} clients.`);
      showActive(active);
    }

    function showActive(i) {
      active = i;
      const on = i >= 0 && i < points.length && geo;
      tip.hidden = !on;
      if (!geo) return;
      geo.guide.style.display = on ? '' : 'none';
      geo.dots.forEach((d) => { d.style.display = on ? '' : 'none'; });
      if (!on) return;
      const r = points[i];
      const x = geo.sx(r.t);
      geo.guide.setAttribute('x1', x);
      geo.guide.setAttribute('x2', x);
      SERIES.forEach((s, n) => {
        geo.dots[n].setAttribute('cx', x);
        geo.dots[n].setAttribute('cy', geo.sy(r[s.key]));
      });

      tip.replaceChildren();
      const date = document.createElement('strong');
      date.textContent = fmtFull.format(r.t);
      tip.append(date);
      SERIES.forEach((s) => {
        const line = document.createElement('span');
        line.className = 'm2l-chart-tip-row';
        const key = document.createElement('i');
        key.style.background = s.color;
        const val = document.createElement('b');
        val.textContent = r[s.key];
        line.append(key, `${s.label} `, val);
        tip.append(line);
      });
      // Beside the point, flipped to the left near the right edge
      const tw = tip.offsetWidth;
      const left = x + 14 + tw > host.clientWidth ? x - 14 - tw : x + 14;
      const highest = Math.min(geo.sy(r.tutors), geo.sy(r.clients));
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${Math.max(0, highest - tip.offsetHeight / 2)}px`;
    }

    function nearest(clientX) {
      const box = host.getBoundingClientRect();
      const x = clientX - box.left;
      let best = 0;
      let bestDist = Infinity;
      points.forEach((r, i) => {
        const d = Math.abs(geo.sx(r.t) - x);
        if (d < bestDist) { bestDist = d; best = i; }
      });
      return best;
    }

    host.addEventListener('pointermove', (e) => { if (geo) showActive(nearest(e.clientX)); });
    host.addEventListener('pointerdown', (e) => { if (geo) showActive(nearest(e.clientX)); });
    host.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') showActive(-1); });
    host.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.key === 'ArrowLeft' ? -1 : 1;
        showActive(active < 0 ? points.length - 1 : Math.max(0, Math.min(points.length - 1, active + step)));
      } else if (e.key === 'Escape') showActive(-1);
    });
    host.addEventListener('blur', () => showActive(-1));

    new ResizeObserver(() => draw()).observe(host);

    return {
      // days = how far back to show (e.g. 91), or 'all'
      setRange(days) {
        if (!rows.length) return [];
        const end = rows[rows.length - 1].t;
        shown = days === 'all' ? rows : rows.filter((r) => r.t >= end - (days - 1) * DAY_MS);
        if (!shown.length) shown = rows.slice(-1);
        active = -1;
        draw();
        return shown;
      },
    };
  }

  window.M2L_GROWTH = { mount };
})();
