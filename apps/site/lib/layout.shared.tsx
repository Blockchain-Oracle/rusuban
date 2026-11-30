import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { appName } from './shared';
import { APP_URL } from './site';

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
      { text: <span className="whitespace-nowrap">Get the app</span>, url: '/download' },
      { text: <span className="whitespace-nowrap">Set up your own</span>, url: '/setup' },
      {
        text: <span className="whitespace-nowrap font-medium text-fd-primary">Demo</span>,
        url: '/demo',
      },
      {
        type: 'button',
        text: <span className="whitespace-nowrap">Open the app</span>,
        url: APP_URL,
        external: true,
      },
    ],
  };
}
