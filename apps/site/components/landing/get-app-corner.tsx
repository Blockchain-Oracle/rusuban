'use client';

import { X } from 'lucide-react';
import { useEffect, useState } from 'react';

const CLOSED = 'rusuban.getApp.closed';

/**
 * Desktop only: once the hero has scrolled away, a small card in the corner offers the app on
 * your phone (scan the QR). Closing it keeps it closed for the visit.
 */
export function GetAppCorner({ qr }: { qr: React.ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let closed = false;
    try {
      closed = sessionStorage.getItem(CLOSED) === '1';
    } catch {}
    if (closed || window.matchMedia('(pointer: coarse)').matches) return;
    const on = () =>
      setShow(window.scrollY > window.innerHeight * 0.8 && window.innerWidth >= 1024);
    on();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, []);
  if (!show) return null;
  return (
    <div className="fixed bottom-6 right-6 z-50 flex w-[260px] items-center gap-4 rounded-card border border-line bg-surface p-4 shadow-[0_24px_50px_-24px_rgba(0,0,0,0.35)] animate-in fade-in slide-in-from-bottom-2">
      <div className="shrink-0">{qr}</div>
      <div className="min-w-0">
        <p className="text-[14px] font-medium text-ink">Rusuban on your phone</p>
        <p className="mt-1 text-[12.5px] leading-5 text-muted">
          Scan with the camera to get the app.
        </p>
        <a
          href="/download"
          className="mt-1.5 inline-block text-[12.5px] font-medium text-primary hover:underline"
        >
          All platforms →
        </a>
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={() => {
          try {
            sessionStorage.setItem(CLOSED, '1');
          } catch {}
          setShow(false);
        }}
        className="absolute right-2 top-2 rounded-md p-1 text-muted hover:bg-tab hover:text-ink"
      >
        <X size={14} />
      </button>
    </div>
  );
}
