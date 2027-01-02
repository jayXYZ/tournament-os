import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { markdownProseClasses } from './markdown-prose'
import { cn } from '@/lib/utils'

export function MarkdownContent({
  markdown,
  className,
}: {
  markdown: string
  className?: string
}) {
  return (
    <div className={cn(markdownProseClasses, className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
    </div>
  )
}
