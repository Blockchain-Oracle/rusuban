import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'Rusuban';
export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';


const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, 'image.png'];

  return { segments, url: getImageUrl(segments, page.locale) };
}
