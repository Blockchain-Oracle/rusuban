import { ImageZoom } from 'fumadocs-ui/components/image-zoom';
import type { ReactNode } from 'react';
import { cx } from '@/components/landing/ui';

/*
 * Real screens from the app, framed the way the landing frames them: a light window with the
 * app's address, zoomable on a tap. Every capture is the live web app at 1920 × 1080, scaled to
 * 1600 wide, with private details blurred.
 */

/**
 * One numbered callout on a capture: a highlight box in the image's own pixels (so it scales with
 * the image) and what that part is for, listed under the shot with the same number.
 */
export type Mark = { x: number; y: number; w: number; h: number; label: ReactNode };

/** The callout colour: the brand's orange, with an ink number (about 10:1 contrast). */
const MARK = '#FC9C06';

export function Shot({
  src,
  alt,
  caption,
  width = 1600,
  height = 900,
  eager = false,
  marks,
}: {
  src: string;
  alt: string;
  caption?: ReactNode;
  width?: number;
  height?: number;
  eager?: boolean;
  marks?: Mark[];
}) {
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <figure className="not-prose my-8">
      <div className="overflow-hidden rounded-[16px] border border-fd-border bg-fd-card shadow-[0_22px_50px_-28px_rgb(0_0_0/0.35)]">
        <div className="flex h-8 items-center gap-1.5 border-b border-fd-border bg-fd-muted/60 px-3.5">
          <span className="size-2.5 rounded-full bg-[#FF5F57]" />
          <span className="size-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="size-2.5 rounded-full bg-[#28C840]" />
          <span className="ms-3 truncate text-[11px] text-fd-muted-foreground">Rusuban</span>
        </div>
        <div className="relative">
          <ImageZoom
            src={src}
            alt={alt}
            width={width}
            height={height}
            loading={eager ? 'eager' : 'lazy'}
            className="block h-auto w-full"
          />
          {marks?.map((m, i) => (
            <span
              key={`${m.x}-${m.y}`}
              aria-hidden
              className="pointer-events-none absolute rounded-[6px] border-2 sm:rounded-[10px] sm:border-[2.5px]"
              style={{
                left: pct(m.x, width),
                top: pct(m.y, height),
                width: pct(m.w, width),
                height: pct(m.h, height),
                borderColor: MARK,
                backgroundColor: `${MARK}0F`,
                boxShadow: `0 0 0 4px ${MARK}26`,
              }}
            >
              <span
                className="absolute -left-2 -top-2 flex size-4 items-center justify-center rounded-full text-[10px] font-semibold leading-none text-black shadow-[0_2px_6px_rgb(0_0_0/0.25)] sm:-left-2.5 sm:-top-2.5 sm:size-[22px] sm:text-[12px]"
                style={{ backgroundColor: MARK }}
              >
                {i + 1}
              </span>
            </span>
          ))}
        </div>
      </div>
      {marks?.length ? (
        <ol className="mx-auto mt-4 grid max-w-[46rem] gap-x-6 gap-y-2 sm:grid-cols-2">
          {marks.map((m, i) => (
            <li
              key={`${m.x}-${m.y}`}
              className="flex items-start gap-2.5 text-[13.5px] leading-snug text-fd-foreground/85"
            >
              <span
                className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-black"
                style={{ backgroundColor: MARK }}
              >
                {i + 1}
              </span>
              <span>{m.label}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {caption ? (
        <figcaption className="mt-3 text-center text-[13px] leading-snug text-fd-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** A phone capture (390 × 844) in a simple phone frame. */
export function Phone({ src, alt, caption }: { src: string; alt: string; caption?: ReactNode }) {
  return (
    <figure className="not-prose m-0 flex flex-col items-center gap-3">
      <div className="w-full max-w-[16rem] rounded-[2.6rem] bg-[#111113] p-[3%] shadow-[0_24px_60px_-20px_rgb(0_0_0/0.45)]">
        <div className="overflow-hidden rounded-[2.2rem] bg-black">
          {/* biome-ignore lint/performance/noImgElement: a static export serves files as they are */}
          <img
            src={src}
            alt={alt}
            loading="lazy"
            decoding="async"
            className="block aspect-[390/844] w-full object-cover object-top"
          />
        </div>
      </div>
      {caption ? (
        <figcaption className="max-w-[16rem] text-center text-[13px] leading-snug text-fd-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** Phones side by side; on a phone they scroll sideways instead of shrinking. */
export function Phones({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose -mx-4 my-8 overflow-x-auto px-4 [scrollbar-width:none]">
      <div className="grid min-w-[34rem] auto-cols-fr grid-flow-col gap-5 sm:min-w-0">
        {children}
      </div>
    </div>
  );
}

const DIAGRAM_SIZE: Record<string, { width: number; height: number }> = {
  approval: { width: 1568, height: 528 },
  'code-task': { width: 1568, height: 698 },
  rewind: { width: 1568, height: 712 },
  system: { width: 1568, height: 1844 },
  wake: { width: 1568, height: 680 },
};

/** An architecture diagram from its Mermaid source: the light picture in light mode, the dark one in dark. */
export function Diagram({
  name,
  alt,
  caption,
  width,
  height,
}: {
  name: string;
  alt: string;
  caption?: string;
  width?: number;
  height?: number;
}) {
  const size = {
    width: width ?? DIAGRAM_SIZE[name]?.width ?? 1600,
    height: height ?? DIAGRAM_SIZE[name]?.height ?? 900,
  };
  return (
    <figure className="not-prose my-8">
      <div className="overflow-hidden rounded-[16px] border border-fd-border bg-fd-card">
        <ImageZoom
          src={`/diagrams/${name}-light.png`}
          alt={alt}
          {...size}
          className="block h-auto w-full dark:hidden"
        />
        <ImageZoom
          src={`/diagrams/${name}-dark.png`}
          alt={alt}
          {...size}
          className="hidden h-auto w-full dark:block"
        />
      </div>
      {caption ? (
        <figcaption className="mt-2.5 text-[13px] text-fd-muted-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  );
}

/** Real service logos in white tiles, as in the app. */
export function Logos({
  items,
  size = 36,
}: {
  items: [slug: string, name: string][];
  size?: number;
}) {
  return (
    <div className="not-prose my-6 flex flex-wrap gap-x-5 gap-y-3">
      {items.map(([slug, name]) => (
        <span key={slug} className="flex items-center gap-2 text-[14px] text-fd-foreground/85">
          <span
            className="flex items-center justify-center rounded-[12px] border border-fd-border bg-white"
            style={{ width: size, height: size }}
          >
            {/* biome-ignore lint/performance/noImgElement: a static export serves files as they are */}
            <img src={`/logos/${slug}.svg`} alt="" width={size * 0.56} height={size * 0.56} />
          </span>
          {name}
        </span>
      ))}
    </div>
  );
}

/** A row of numbers from the code, each with what it means. */
export function Stats({ items }: { items: [value: string, label: string][] }) {
  return (
    <div className="not-prose my-6 grid grid-cols-2 gap-3 md:grid-cols-4">
      {items.map(([value, label], i) => (
        <div
          key={label}
          className={cx(
            'rounded-[18px] p-4',
            i === 0
              ? 'bg-[#000] text-white dark:bg-fd-primary'
              : 'border border-fd-border bg-fd-card',
          )}
        >
          <p className="text-[26px] font-medium leading-none tracking-tight">{value}</p>
          <p
            className={cx(
              'mt-2 text-[13px] leading-snug',
              i === 0 ? 'text-white/70' : 'text-fd-muted-foreground',
            )}
          >
            {label}
          </p>
        </div>
      ))}
    </div>
  );
}

/** The approval card's words, quoted exactly as the app shows them. */
export function Quote({ children, who }: { children: ReactNode; who?: string }) {
  return (
    <div className="not-prose my-5 rounded-[16px] border border-fd-border bg-fd-card px-5 py-4">
      <p className="text-[15px] leading-7 text-fd-foreground">{children}</p>
      {who ? (
        <p className="mt-1.5 text-[12px] uppercase tracking-[0.12em] text-fd-muted-foreground">
          {who}
        </p>
      ) : null}
    </div>
  );
}

/** One service's logo and name, inline (for table cells). */
export function Brand({ slug, name }: { slug: string; name: string }) {
  return (
    <span className="not-prose inline-flex items-center gap-2 whitespace-nowrap align-middle">
      <span className="inline-flex size-6 items-center justify-center rounded-[8px] border border-fd-border bg-white">
        {/* biome-ignore lint/performance/noImgElement: a static export serves files as they are */}
        <img src={`/logos/${slug}.svg`} alt="" width={14} height={14} />
      </span>
      {name}
    </span>
  );
}
