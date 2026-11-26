import type { ReactNode } from 'react';

/** Small shared pieces of the landing (ChronoTask: pill labels, white logo tiles, two-tone type). */

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** ChronoTask's pill section label, with a status dot (21st "Pill" 1600, our tokens). */
export function Pill({
  children,
  dot = 'primary',
}: {
  children: ReactNode;
  dot?: 'primary' | 'success' | 'orange';
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] text-ink shadow-sm">
      <span
        className={cx(
          'size-1.5 rounded-full',
          dot === 'primary' && 'bg-primary',
          dot === 'success' && 'bg-success',
          dot === 'orange' && 'bg-orange',
        )}
      />
      {children}
    </span>
  );
}

/** A real service logo in a white rounded tile. */
export function Logo({
  slug,
  name,
  size = 36,
  className,
}: {
  slug: string;
  name: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-tile border border-line bg-white shadow-sm',
        className,
      )}
      style={{ width: size, height: size }}
      title={name}
    >
      {/* biome-ignore lint/performance/noImgElement: a static export serves the SVGs as they are */}
      <img src={`/logos/${slug}.svg`} alt={name} width={size * 0.56} height={size * 0.56} />
    </span>
  );
}

export function Mark({ size = 36 }: { size?: number }) {
  // biome-ignore lint/performance/noImgElement: a static export serves the SVG as it is
  return <img src="/mark.svg" alt="Rusuban" width={size} height={size} />;
}

/** "Muted words, ink words" headings (ChronoTask). */
export function TwoTone({
  muted,
  ink,
  as: Tag = 'h2',
  className,
}: {
  muted: string;
  ink: string;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
}) {
  return (
    <Tag className={cx('font-medium tracking-[-0.02em] text-muted', className)}>
      {muted} <span className="text-ink">{ink}</span>
    </Tag>
  );
}

export function Section({
  id,
  children,
  className,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={cx('mx-auto w-full max-w-[1180px] scroll-mt-24 px-5 md:px-8', className)}
    >
      {children}
    </section>
  );
}

/** Numbered square priority badge (ChronoTask). */
export function Badge({ n, tone }: { n: number; tone: 'red' | 'orange' | 'yellow' | 'green' }) {
  const bg = { red: '#FF4A2A', orange: '#FC9C06', yellow: '#F7C531', green: '#2BB673' }[tone];
  return (
    <span
      className="inline-flex size-5 items-center justify-center rounded-md text-[11px] font-semibold text-white"
      style={{ background: bg }}
    >
      {n}
    </span>
  );
}
