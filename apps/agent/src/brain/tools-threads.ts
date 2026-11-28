import { tool } from 'ai';
import { z } from 'zod';
import { announce } from '../core/announce.ts';
import { addTaskMessage, ensureConversation, queueRun } from './runs.ts';
import type { RunScope } from './tools.ts';

/** Threads one run may start (a list of jobs said in one breath, not a flood). */
const MAX_THREADS_PER_RUN = 6;

/**
 * Threads the agent starts itself, and questions it asks back. Each job the owner hands over in
 * one message can get its own thread that runs on its own, so Home stays readable and every job
 * can be followed; a question with ready answers stops the run until the owner taps one.
 */
export function threadTools(s: RunScope & { inTask?: boolean }) {
  let started = 0;
  return {
    start_thread: tool({
      description:
        "Start a separate thread for one job and set it running there on its own: use it when the owner hands you several jobs at once (one thread each), or for a follow-up that deserves its own place (a long research, a booking, a chase). Give it a short title and the task in full, in the owner's words plus what you already know. The new thread does the work and reports back; you just say in one short line what you started. Don't use it for a quick answer you can give right here.",
      inputSchema: z.object({
        title: z.string().min(2).max(60).describe('A short name, e.g. "Library research"'),
        task: z
          .string()
          .min(10)
          .max(2_000)
          .describe('What to do, completely: the owner’s request and any details already known'),
      }),
      execute: async ({ title, task }) => {
        if (s.inTask)
          return {
            started: false,
            note: 'This thread was itself started for one job: do the work here instead.',
          };
        if (started >= MAX_THREADS_PER_RUN)
          return { started: false, note: `At most ${MAX_THREADS_PER_RUN} threads at once.` };
        started++;
        const id = ensureConversation(s.db, undefined, title);
        addTaskMessage(s.db, id, { text: task, from: s.conversationId });
        queueRun(s.db, id, 'you');
        void s.kick?.('thread.new');
        announce(s.db, { kind: 'thread', title, href: `/chat/${id}`, conversationId: id });
        return { started: true, threadId: id, title, link: `/chat/${id}` };
      },
    }),
    ask_owner: tool({
      description:
        "Ask the owner one short question you can't go on without (a time, which of two options, a name), with up to five ready answers they can tap. The run pauses until they answer. Only ask when guessing would be wrong; otherwise pick the sensible choice and say so.",
      inputSchema: z.object({
        question: z.string().min(3).max(200),
        choices: z.array(z.string().min(1).max(40)).max(5).default([]),
      }),
      execute: async ({ question, choices }) => ({ asked: true, question, choices }),
    }),
  };
}
