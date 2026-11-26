import type { Metadata } from 'next';
import { Figtree } from 'next/font/google';
import { Provider } from '@/components/provider';
import { SITE_URL } from '@/lib/site';
import './global.css';

const figtree = Figtree({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-figtree',
});

const title = 'Rusuban — everything that needs you, handled by your own agent';
const description =
  'A personal agent on its own Fly.io Sprite: it sorts your mail, chases refunds, calls businesses, runs errands and writes code, and nothing leaves without your OK.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: title, template: '%s · Rusuban' },
  description,
  openGraph: { title, description, siteName: 'Rusuban', type: 'website' },
  twitter: { card: 'summary_large_image', title, description },
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={figtree.variable} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
