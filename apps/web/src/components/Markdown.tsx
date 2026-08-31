import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from './ui';

const components: Components = {
  p: ({ children, ...props }) => (
    <p {...props} className="my-3 text-sm leading-relaxed text-ink first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  h1: ({ children, ...props }) => (
    <h1 {...props} className="mb-2 mt-5 text-lg font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children, ...props }) => (
    <h2 {...props} className="mb-2 mt-5 text-base font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children, ...props }) => (
    <h3 {...props} className="mb-1.5 mt-4 text-sm font-semibold text-ink first:mt-0">
      {children}
    </h3>
  ),
  strong: ({ children, ...props }) => (
    <strong {...props} className="font-semibold text-ink">
      {children}
    </strong>
  ),
  em: ({ children, ...props }) => (
    <em {...props} className="italic text-ink-2">
      {children}
    </em>
  ),
  ul: ({ children, ...props }) => (
    <ul
      {...props}
      className="my-3 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-2 marker:text-zinc-400"
    >
      {children}
    </ul>
  ),
  ol: ({ children, ...props }) => (
    <ol
      {...props}
      className="my-3 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-ink-2 marker:text-zinc-400"
    >
      {children}
    </ol>
  ),
  li: ({ children, ...props }) => (
    <li {...props} className="pl-1">
      {children}
    </li>
  ),
  a: ({ children, ...props }) => (
    <a
      {...props}
      target="_blank"
      rel="noreferrer noopener"
      className="text-accent-ink underline decoration-emerald-500/40 underline-offset-2 transition-colors duration-150 hover:decoration-emerald-500"
    >
      {children}
    </a>
  ),
  blockquote: ({ children, ...props }) => (
    <blockquote
      {...props}
      className="my-3 border-l-2 border-edge-strong pl-3 text-sm italic text-ink-2"
    >
      {children}
    </blockquote>
  ),
  code: ({ className, children, ...props }) => {
    const isBlock = className?.includes('language-');
    if (isBlock) {
      return (
        <code {...props} className={cn('block font-mono text-xs leading-relaxed', className)}>
          {children}
        </code>
      );
    }
    return (
      <code {...props} className="rounded bg-tag px-1.5 py-0.5 font-mono text-[11px] text-ink-2">
        {children}
      </code>
    );
  },
  pre: ({ children, ...props }) => (
    <pre
      {...props}
      className="my-3 overflow-x-auto rounded-lg border border-edge bg-surface-2 p-3 text-xs leading-relaxed"
    >
      {children}
    </pre>
  ),
  hr: ({ ...props }) => <hr {...props} className="my-4 border-edge" />,
  table: ({ children, ...props }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-edge">
      <table {...props} className="w-full text-sm">
        {children}
      </table>
    </div>
  ),
  th: ({ children, ...props }) => (
    <th
      {...props}
      className="bg-thead px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-ink-3"
    >
      {children}
    </th>
  ),
  td: ({ children, ...props }) => (
    <td {...props} className="border-t border-edge px-3 py-2 text-sm text-ink-2">
      {children}
    </td>
  ),
};

export function Markdown({ content }: { content: string }) {
  return (
    <div className="text-sm">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
