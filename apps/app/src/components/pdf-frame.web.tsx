/**
 * A paper's reader on the web: the agent's own reader page (pdf.js) in a frame, opened at a
 * page. Its origin is the agent's, never this app's, so it can read the PDF beside it and
 * nothing of the app.
 */
export function PdfFrame({ url, title }: { url: string; title: string }) {
  return (
    <iframe
      title={title}
      src={url}
      sandbox="allow-scripts allow-same-origin"
      referrerPolicy="no-referrer"
      style={{ width: '100%', height: '100%', minHeight: 520, border: 0, borderRadius: 18 }}
    />
  );
}
