import { Hono } from 'hono';
import { saveUpload, UploadError } from '../modules/uploads/uploads.ts';
import type { AppEnv, Deps } from './context.ts';

/** Attach a file in chat: PDF, text, Markdown, CSV or JSON, up to 15 MB. Only its text is kept. */
export function fileRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  app.post('/files', async (c) => {
    const body = await c.req.parseBody().catch(() => null);
    const file = body?.file;
    if (!(file instanceof File)) return c.json({ error: 'bad_request' }, 400);
    try {
      const u = await saveUpload(db, file);
      return c.json(
        {
          id: u.id,
          name: u.name,
          pages: u.totalPages,
          chars: u.pages ? u.pages.join('').length : (u.text ?? '').length,
        },
        201,
      );
    } catch (err) {
      if (err instanceof UploadError)
        return c.json({ error: err.code }, err.code === 'too_large' ? 413 : 415);
      throw err;
    }
  });
  return app;
}
