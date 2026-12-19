import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

interface MarkdownMessageProps {
  content: string;
  isStreaming?: boolean;
}

function isSafeHref(href?: string): boolean {
  if (!href) return false;
  if (href.startsWith('#') || href.startsWith('/')) return true;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

interface CodeBlockProps {
  language: string;
  code: string;
}

function CodeBlock({ language, code }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Буфер обмена недоступен
    }
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-xl border border-[var(--cx-border)] bg-[var(--cx-code-bg)]">
      <div className="flex items-center justify-between border-b border-white/10 bg-black/25 px-3.5 py-2">
        <span className="font-mono text-xs text-[#94A3B8]">
          {language || 'код'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] whitespace-nowrap shrink-0"
          aria-label="Скопировать фрагмент кода"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span className="text-[#38BDF8]">Скопировано</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span>Копировать</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed text-[#E2E8F0]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownMessage({ content, isStreaming = false }: MarkdownMessageProps) {
  if (!content && isStreaming) {
    return (
      <div
        className="flex items-center gap-3 py-2 text-sm text-[var(--cx-text-muted)]"
        role="status"
        aria-live="polite"
        aria-label="Codex AI формирует ответ"
      >
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span
            className="codex-loading-dot h-2 w-2 rounded-full bg-[var(--cx-accent-text)]"
            style={{ animationDelay: '0ms' }}
          />
          <span
            className="codex-loading-dot h-2 w-2 rounded-full bg-[var(--cx-accent-raw)]"
            style={{ animationDelay: '160ms' }}
          />
          <span
            className="codex-loading-dot h-2 w-2 rounded-full bg-[var(--cx-accent-2)]"
            style={{ animationDelay: '320ms' }}
          />
        </div>
        <span className="text-xs font-medium text-[var(--cx-text-muted)]">Думаю и анализирую...</span>
      </div>
    );
  }

  return (
    <div
      className={`codex-chat-text text-[var(--cx-text)] break-words ${
        isStreaming ? 'codex-streaming-cursor' : ''
      }`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-5 mb-2.5 font-[family-name:var(--font-display)] font-semibold tracking-tight text-[var(--cx-text)] first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-5 mb-2 font-[family-name:var(--font-display)] font-semibold tracking-tight text-[var(--cx-text)] first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-4 mb-1.5 font-[family-name:var(--font-display)] font-semibold text-[var(--cx-text)] first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="mb-3 last:mb-0 text-[var(--cx-text-body)]">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="mb-3 ml-5 list-disc space-y-1.5 text-[var(--cx-text-body)] last:mb-0">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-3 ml-5 list-decimal space-y-1.5 text-[var(--cx-text-body)] last:mb-0">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-1 leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)] px-4 py-2.5 text-[var(--cx-text-muted)]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-5 border-[var(--cx-border)]" />,
          a: ({ href, children }) => {
            if (!isSafeHref(href)) {
              return <span className="text-[var(--cx-text-muted)] underline">{children}</span>;
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--cx-accent-text)] underline decoration-[var(--cx-accent-border)] underline-offset-2 transition-colors hover:brightness-110"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="my-3.5 overflow-x-auto rounded-xl border border-[var(--cx-border)]">
              <table className="w-full border-collapse text-left text-sm">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-[var(--cx-border)] bg-[var(--cx-surface)] text-xs font-semibold text-[var(--cx-text-body)]">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-medium">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-t border-[var(--cx-border)] px-3.5 py-2 text-[var(--cx-text-body)] tabular-nums">
              {children}
            </td>
          ),
          code: ({ className, children, ...props }) => {
            const match = /language-(\w+)/.exec(className || '');
            const text = String(children).replace(/\n$/, '');
            const isBlock = Boolean(match) || text.includes('\n');

            if (isBlock) {
              return <CodeBlock language={match?.[1] || ''} code={text} />;
            }

            return (
              <code
                {...props}
                className="rounded-md border border-[var(--cx-border)] bg-[var(--cx-input)] px-1.5 py-0.5 font-mono text-[var(--cx-accent-text)]"
              >
                {children}
              </code>
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
