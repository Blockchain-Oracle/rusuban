import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { APP_URL } from './site';
import { appName } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      url: '/',
      title: (
        <span className="flex items-center gap-2 font-medium">
          {/* biome-ignore lint/performance/noImgElement: a static export serves files as they are */}
          <img src="/mark.svg" alt="" width={24} height={24} />
          {appName}
        </span>
      ),
    },
    links: [
      { text: 'Live', url: '/live' },
      { text: 'Set up your own', url: '/setup' },
      { type: 'button', text: 'Open the app', url: APP_URL, external: true },
    ],
  };
}
