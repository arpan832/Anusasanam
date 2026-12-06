import * as React from 'react';
import { cn } from '@/lib/utils';

function renderInline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|_[^_]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-surface-recessed border border-border px-1 py-0.5 font-mono text-[11.5px] text-primary"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      parts.push(
        <em key={key++} className="italic text-foreground/90">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function MarkdownView({ content, className }: { content: string; className?: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  lines.forEach((raw, idx) => {
    const line = raw;
    if (line.trim().startsWith('```')) {
      if (inCode) {
        blocks.push(
          <pre
            key={`code-${idx}`}
            className="my-2 overflow-x-auto rounded-md border border-border bg-surface-recessed p-3 font-mono text-[11.5px] text-foreground/90"
          >
            {codeLines.join('\n')}
          </pre>,
        );
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      return;
    }
    if (inCode) {
      codeLines.push(line);
      return;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      blocks.push(<div key={idx} className="h-2" />);
      return;
    }
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h4 key={idx} className="mt-2 mb-1 text-[14px] font-semibold tracking-[-0.01em] text-foreground">
          {renderInline(trimmed.slice(4))}
        </h4>,
      );
    } else if (trimmed.startsWith('## ')) {
      blocks.push(
        <h3 key={idx} className="mt-3 mb-1 text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          {renderInline(trimmed.slice(3))}
        </h3>,
      );
    } else if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={idx}
          className="my-1.5 rounded-r-md border-l-2 border-primary/50 bg-primary/5 px-3 py-1.5 text-[12px] text-muted-foreground"
        >
          {renderInline(trimmed.slice(2))}
        </blockquote>,
      );
    } else if (/^(\s*)[-*]\s+/.test(line)) {
      const indent = line.startsWith('  ') ? 'pl-5' : 'pl-2';
      blocks.push(
        <div key={idx} className={cn('flex items-start gap-2 text-[13px] leading-relaxed', indent)}>
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary/70" />
          <span className="text-foreground/90">{renderInline(trimmed.replace(/^[-*]\s+/, ''))}</span>
        </div>,
      );
    } else if (/^\d+\.\s+/.test(trimmed)) {
      const num = trimmed.match(/^(\d+)\.\s+/)?.[1];
      blocks.push(
        <div key={idx} className="flex items-start gap-2 pl-2 text-[13px] leading-relaxed">
          <span className="font-mono text-[11.5px] font-medium text-primary mt-0.5">{num}.</span>
          <span className="text-foreground/90">{renderInline(trimmed.replace(/^\d+\.\s+/, ''))}</span>
        </div>,
      );
    } else {
      blocks.push(
        <p key={idx} className="text-[13px] leading-relaxed text-foreground/90">
          {renderInline(trimmed)}
        </p>,
      );
    }
  });

  return <div className={cn('space-y-0.5', className)}>{blocks}</div>;
}
