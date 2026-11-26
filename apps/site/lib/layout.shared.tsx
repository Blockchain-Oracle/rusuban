import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { appName } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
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
    ],
  };
}
