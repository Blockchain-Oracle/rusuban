/**
 * Turns a mini-app page into the document the app or a share link shows (PLAN §2.8.13). A CSP
 * meta tag goes first, before anything the page wrote (several policies only ever tighten, so the
 * page can't loosen it), and the data is inlined as a script value escaped for HTML, so no row can
 * close the script.
 *
 * CSP can't stop a page navigating itself (`location = 'https://x/?data=…'`), so the page never
 * runs at the top: it is framed inside a script-free wrapper whose policy allows no frames, and
 * the browser then refuses the framed page's own navigations before any request leaves (checked
 * in Chromium 2026-11-26, Codex S08 #2). Share links serve the wrapper with the same policy as a
 * header plus `sandbox`.
 */

export const APP_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; media-src 'none'; form-action 'none'; base-uri 'none'";

/** Header form for share links: an opaque origin with no network, even opened as a full page. */
export const SHARE_CSP = `sandbox allow-scripts; ${APP_CSP}; frame-ancestors 'none'`;

const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The page inside the wrapper. `default-src 'none'` covers frame-src, so the framed page can't
 * navigate itself anywhere; the srcdoc page inherits this policy, and it adds its own.
 */
export function framed(html: string, data: unknown): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${APP_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;height:100%;background:transparent}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe sandbox="allow-scripts" title="Mini-app" srcdoc="${attr(renderApp(html, data))}"></iframe></body></html>`;
}

function scriptJson(value: unknown): string {
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .split(LS)
    .join('\\u2028')
    .split(PS)
    .join('\\u2029');
}

export function renderApp(html: string, data: unknown): string {
  const head = `<meta http-equiv="Content-Security-Policy" content="${APP_CSP}"><script>window.__RUSUBAN_DATA__=${scriptJson(data)};</script>`;
  // First thing after the doctype: the parser opens <head> for it, so nothing the page wrote can
  // run before the policy (the page's own <html>/<head> tags merge into these).
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0] ?? '';
  return `${doctype || '<!doctype html>'}${head}${html.slice(doctype.length)}`;
}
