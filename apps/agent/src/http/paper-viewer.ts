/**
 * The paper reader: one small page the agent serves next to the PDF (same origin, so it reads
 * `doc.pdf` beside it, also through the Cloud proxy). pdf.js's legacy build, pinned, draws only
 * the pages near the screen, so a 40-page paper stays light on a phone. The same page runs in
 * the web app's frame and the phone's WebView, and opens at `?page=N`.
 */
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build';

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export function viewerHtml(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=5,user-scalable=yes">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; --bg: #EFF3F4; --ink: #000; --muted: #6b6b6b; --card: #fff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0e0e0e; --ink: #fff; --muted: #a3a3a3; --card: #1a1a1a; } }
  :root[data-theme="light"] { --bg: #EFF3F4; --ink: #000; --muted: #6b6b6b; --card: #fff; }
  :root[data-theme="dark"] { --bg: #0e0e0e; --ink: #fff; --muted: #a3a3a3; --card: #1a1a1a; }
  html, body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.4 -apple-system, system-ui, sans-serif; }
  #pages { padding: 12px 0 64px; }
  .page { margin: 0 auto 10px; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.18); }
  .page canvas { display: block; width: 100%; height: 100%; }
  #where { position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%); background: var(--card);
    color: var(--ink); border-radius: 999px; padding: 6px 12px; font-size: 12.5px; box-shadow: 0 1px 6px rgba(0,0,0,.2); }
  #note { padding: 48px 20px; text-align: center; color: var(--muted); }
</style>
</head>
<body>
<div id="pages"></div>
<div id="note">Opening the PDF…</div>
<div id="where" hidden></div>
<script type="module">
const q = new URLSearchParams(location.search);
if (q.get('theme') === 'dark' || q.get('theme') === 'light') document.documentElement.dataset.theme = q.get('theme');
const note = document.getElementById('note');
const where = document.getElementById('where');
try {
  const pdfjs = await import('${PDFJS}/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '${PDFJS}/pdf.worker.min.mjs';
  const pdf = await pdfjs.getDocument({ url: 'doc.pdf' }).promise;
  const go = Math.min(Math.max(1, Number(q.get('page')) || 1), pdf.numPages);
  const box = document.getElementById('pages');
  const width = Math.min(box.clientWidth - 16, 900);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const holders = [];
  // Placeholders of the right height first, so opening at a page lands exactly there.
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const v = page.getViewport({ scale: 1 });
    const scale = width / v.width;
    const div = document.createElement('div');
    div.className = 'page';
    div.id = 'p' + n;
    div.style.width = width + 'px';
    div.style.height = v.height * scale + 'px';
    box.append(div);
    holders.push({ n, page, scale, div });
  }
  note.remove();
  const draw = async (h) => {
    if (h.div.firstChild) return;
    const vp = h.page.getViewport({ scale: h.scale * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    h.div.append(canvas);
    await h.page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  };
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const h = holders[Number(e.target.id.slice(1)) - 1];
      if (e.isIntersecting) draw(h);
      else if (e.boundingClientRect.top < -3000 || e.boundingClientRect.top > 5000) {
        h.div.replaceChildren();
        h.page.cleanup();
      }
    }
  }, { rootMargin: '1500px 0px' });
  holders.forEach((h) => seen.observe(h.div));
  // Which page is in view, in the corner.
  const current = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) where.textContent = 'p. ' + e.target.id.slice(1) + ' of ' + pdf.numPages;
  }, { threshold: 0.5 });
  holders.forEach((h) => current.observe(h.div));
  where.hidden = false;
  document.getElementById('p' + go).scrollIntoView();
} catch (err) {
  note.textContent = 'Couldn’t open this PDF. Close it and open the paper again.';
  console.error(err);
}
</script>
</body>
</html>`;
}
