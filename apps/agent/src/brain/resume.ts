import { eq } from 'drizzle-orm';
import { onAppBack } from '../core/app-back.ts';
import { conversations } from '../db/schema.ts';
import { appName, takeResumes } from '../modules/apps/access.ts';
import { addEventMessage, queueRun } from './runs.ts';

/**
 * When an app is connected or reconnected, whatever stopped for it finishes in the chat where it
 * stopped: an event says so and a run picks it up (the save to Drive, the calendar card). The
 * owner sees "Google Drive is connected again" and the thing they asked for, done. A chat
 * deleted meanwhile is skipped; nothing here can get in the way of connecting the app.
 */
onAppBack((db, slug) => {
  for (const r of takeResumes(db, slug)) {
    try {
      const still = db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, r.conversationId))
        .get();
      if (!still) continue;
      addEventMessage(db, r.conversationId, {
        kind: 'app',
        title: appName(db, slug),
        status: 'connected',
        resume: r.what,
      });
      queueRun(db, r.conversationId, 'system');
    } catch {
      // A resume that can't be posted is dropped; the app is connected either way.
    }
  }
});
