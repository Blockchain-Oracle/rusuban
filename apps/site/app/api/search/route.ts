import { createFromSource } from 'fumadocs-core/search/server';
import { source } from '@/lib/source';

export const revalidate = false;

interface Structured {
  headings: { id: string; content: string }[];
  contents: { heading: string | undefined; content: string }[];
}

/**
 * A record that is only a self-closing component's own source (<Shot src=… alt=… />), not prose
 * a reader sees. Components with children (a <Quote>) keep their text.
 */
const JSX = /^\s*<[A-Z][\w.]*\b[^>]*\/>\s*$/;

export const { staticGET: GET } = createFromSource(source, {
  // https://docs.orama.com/docs/orama-js/supported-languages
  language: 'english',
  buildIndex: async (page) => {
    const raw = (page.data as { structuredData?: Structured | (() => Promise<Structured>) })
      .structuredData;
    const data = typeof raw === 'function' ? await raw() : raw;
    return {
      id: page.url,
      url: page.url,
      title: page.data.title ?? page.url,
      description: page.data.description,
      structuredData: {
        headings: data?.headings ?? [],
        contents: (data?.contents ?? []).filter((c) => !JSX.test(c.content)),
      },
    };
  },
});
