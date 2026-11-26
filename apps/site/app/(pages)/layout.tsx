import { Footer, Nav } from '@/components/landing/sections';

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <div className="dots flex min-h-screen flex-col bg-canvas">
      <Nav />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
