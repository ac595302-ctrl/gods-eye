import React, { useEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';

type ModelThinkingPanelProps = {
  thinking: string;
  status?: 'streaming' | 'done';
  source?: 'native' | 'prompted';
  defaultExpanded?: boolean;
  /** What can be done with this text: it stands below it, only while it is open. */
  children?: React.ReactNode;
};

/** What the model wrote while it worked: open while it writes, one quiet line afterwards. */
export default function ModelThinkingPanel({
  thinking,
  status = 'done',
  source = 'native',
  defaultExpanded = false,
  children,
}: ModelThinkingPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isStreaming = status === 'streaming';

  useEffect(() => {
    if (!isStreaming || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [thinking, isStreaming]);

  if (!thinking.trim()) return null;

  return (
    <details className="group text-[13px] text-(--ge-ink-3)" open={defaultExpanded || isStreaming}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 [&::-webkit-details-marker]:hidden">
        {isStreaming ? 'Thinking…' : source === 'native' ? 'Model reasoning' : 'Prompt trace'}
        <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div ref={scrollRef} className="max-h-72 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words pb-2 leading-relaxed text-(--ge-ink-2)">
        {thinking}
      </div>
      {children}
    </details>
  );
}
