'use client';

import { useState } from 'react';

/** A command in a dark tile with a copy button (setup card, /setup). */
export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-tile bg-night px-4 py-3 font-mono text-[13px] text-white">
      <span className="select-none text-white/40">$</span>
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{command}</code>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(command);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 font-sans text-[12px] transition hover:bg-white/20"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
