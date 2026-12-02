"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

/** Một dòng lệnh kèm nút sao chép. */
export function CopyCommand({
  command,
  copyLabel,
  copiedLabel,
}: {
  command: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Trình duyệt chặn clipboard: người dùng vẫn chọn và chép tay được.
    }
  };

  return (
    <div className="flex items-start gap-3 rounded-lg border border-white/10 bg-black/40 p-3">
      <code className="flex-1 font-mono text-[12.5px] leading-relaxed break-all text-white/85">{command}</code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? copiedLabel : copyLabel}
        className="shrink-0 rounded-md border border-white/10 p-1.5 text-white/60 transition-colors hover:border-indigo-400/60 hover:text-white"
      >
        {copied ? <CheckIcon className="size-3.5 text-indigo-300" /> : <CopyIcon className="size-3.5" />}
      </button>
    </div>
  );
}
