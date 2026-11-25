/**
 * The mini-app template (PLAN S08, C10, §2.8.13). A mini-app is one self-contained HTML file:
 * inline CSS and JS, no network (the agent serves it with `connect-src 'none'` inside a sandboxed
 * frame), data handed in once by the app as the approved snapshot. The builder sees the data's
 * shape and a made-up sample, never the owner's real data.
 */

export const APP_AGENTS_MD = `# Building a Rusuban mini-app

You are editing \`index.html\`: one self-contained page that runs inside the Rusuban app.

Hard rules (the page is served with a strict Content-Security-Policy; anything else simply fails):
- Everything inline in \`index.html\`: CSS in <style>, JS in <script>. No other files.
- No network at all: no fetch, no XHR, no external scripts, fonts, images or CDNs.
- Data arrives once through \`rusuban.onData((data) => …)\` (already wired in the template).
  Its shape is described in \`schema.json\`; \`sample.json\` is made-up data in that shape, for
  your own checks only. Never paste sample values into the page as if they were real.
- Render text with textContent, never innerHTML with data values (the data is someone's mail,
  merchants and names).
- Keep the template's design tokens and helpers (rb.money, rb.date, rb.bars, rb.spark), and keep
  its \`:root\` block and its \`prefers-color-scheme: dark\` block exactly as they are. Every
  colour in the page comes from those variables (var(--canvas), var(--surface), var(--ink),
  var(--muted), var(--line), var(--primary), var(--orange), var(--danger)): never hard-code a
  background or text colour, so the page matches the Rusuban app in light and in dark mode.

Design: calm and dense like a good dashboard. Large rounded white cards (var(--surface)) on the
light grey canvas (var(--canvas)), one big
number per card where it matters, muted labels, the blue accent for primary data, orange for
money owed or warnings. Few words. Make it look finished: empty states, sensible sorting,
formatted money and dates.

When you're done, say in two sentences what the page shows.
`;

export const APP_TEMPLATE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mini-app</title>
<style>
  :root {
    --canvas: #F8F8F8; --surface: #FFFFFF; --tab: #EFF3F4; --ink: #000000; --muted: #A3A3A3;
    --line: #E6E8EA; --primary: #097BFF; --cyan: #1EC7FA; --orange: #FC9C06; --danger: #FF4A2A;
    --radius: 22px;
    color-scheme: light dark;
  }
  @media (prefers-color-scheme: dark) {
    :root { --canvas: #0B0B0C; --surface: #161618; --tab: #1E1F22; --ink: #FFFFFF; --muted: #8C8C8C; --line: #2A2B2E; }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--canvas); color: var(--ink);
    font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif; }
  main { max-width: 960px; margin: 0 auto; padding: 20px 16px 40px; display: grid; gap: 14px; }
  h1 { font-size: 26px; line-height: 1.15; font-weight: 500; margin: 4px 0 6px; letter-spacing: -0.01em; }
  h1 .soft { color: var(--muted); }
  .grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
  .card { background: var(--surface); border-radius: var(--radius); padding: 18px; border: 1px solid var(--line); }
  .label { color: var(--muted); font-size: 13px; }
  .big { font-size: 34px; font-weight: 500; letter-spacing: -0.02em; margin-top: 4px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
  .row:first-child { border-top: 0; }
  .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; background: var(--tab); font-size: 12px; }
  .money-card { background: linear-gradient(135deg, #FC9C06, #FFD45C); color: #000; border: 0; }
  .empty { color: var(--muted); text-align: center; padding: 28px 0; }
  svg text { fill: var(--muted); font-size: 11px; }
</style>
</head>
<body>
<main id="root">
  <h1><span class="soft">Loading</span> your data…</h1>
</main>
<script>
  // ── Rusuban bridge (keep) ─────────────────────────────────────────────
  window.rusuban = (function () {
    var handlers = [], data = null;
    function deliver(d) { data = d; handlers.forEach(function (h) { try { h(d); } catch (e) { console.error(e); } }); }
    window.addEventListener('message', function (e) {
      if (e && e.data && e.data.type === 'rusuban:data') deliver(e.data.data);
    });
    if (window.__RUSUBAN_DATA__) setTimeout(function () { deliver(window.__RUSUBAN_DATA__); }, 0);
    return { onData: function (fn) { handlers.push(fn); if (data) fn(data); } };
  })();

  // ── Helpers (keep) ────────────────────────────────────────────────────
  window.rb = {
    el: function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; },
    money: function (minor, currency) {
      var zero = ['JPY', 'KRW', 'XOF'].indexOf(currency) >= 0;
      try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: zero ? 0 : 2 }).format(zero ? minor : minor / 100); }
      catch (e) { return (currency || '') + ' ' + (zero ? minor : (minor / 100).toFixed(2)); }
    },
    date: function (ms) { return ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''; },
    // Horizontal bars: rows [{ label, value, display }]
    bars: function (rows, color) {
      var max = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
      var wrap = rb.el('div');
      rows.forEach(function (r) {
        var line = rb.el('div'); line.style.margin = '8px 0';
        var top = rb.el('div', 'row'); top.style.border = '0'; top.style.padding = '0 0 4px';
        top.appendChild(rb.el('span', null, r.label)); top.appendChild(rb.el('span', 'label', r.display != null ? r.display : r.value));
        var track = rb.el('div'); track.style.cssText = 'height:8px;border-radius:8px;background:var(--tab);overflow:hidden';
        var fill = rb.el('div'); fill.style.cssText = 'height:100%;border-radius:8px;background:' + (color || 'var(--primary)') + ';width:' + Math.max(2, (r.value / max) * 100) + '%';
        track.appendChild(fill); line.appendChild(top); line.appendChild(track); wrap.appendChild(line);
      });
      return wrap;
    },
    // A small line chart for a series of numbers.
    spark: function (values, color) {
      var w = 280, h = 64, ns = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.style.width = '100%';
      if (!values.length) return svg;
      var max = Math.max.apply(null, values), min = Math.min.apply(null, values), span = max - min || 1;
      var pts = values.map(function (v, i) { return (i / Math.max(1, values.length - 1)) * w + ',' + (h - 6 - ((v - min) / span) * (h - 12)); }).join(' ');
      var line = document.createElementNS(ns, 'polyline'); line.setAttribute('points', pts); line.setAttribute('fill', 'none');
      line.setAttribute('stroke', color || 'var(--primary)'); line.setAttribute('stroke-width', '2.5'); line.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(line); return svg;
    }
  };

  // ── The page (replace this part) ──────────────────────────────────────
  rusuban.onData(function (data) {
    var root = document.getElementById('root');
    root.textContent = '';
    var h = rb.el('h1'); h.appendChild(rb.el('span', 'soft', 'Your ')); h.appendChild(document.createTextNode('mini-app'));
    root.appendChild(h);
    var card = rb.el('div', 'card');
    card.appendChild(rb.el('div', 'label', 'Datasets'));
    card.appendChild(rb.el('div', 'big', Object.keys(data || {}).length));
    root.appendChild(card);
  });
</script>
</body>
</html>
`;
