import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';

type SafeMarkdownProps = {
  children: string;
  className?: string;
  components?: Components;
};

export function SafeMarkdown({ children, className, components }: SafeMarkdownProps) {
  const markdown = (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeSanitize]}
      components={components}
    >
      {children}
    </ReactMarkdown>
  );

  if (className) {
    return <div className={className}>{markdown}</div>;
  }
  return markdown;
}
