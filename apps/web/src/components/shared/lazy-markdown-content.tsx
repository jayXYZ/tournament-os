import { lazy } from 'react'

// Only an event with a description needs the Markdown renderer. If it can't
// load, show the text as written: registration must not go down with it.
export const LazyMarkdownContent = lazy(() =>
  import('@/components/shared/markdown-content').then(
    (module) => ({ default: module.MarkdownContent }),
    () => ({ default: PlainDetails }),
  ),
)

function PlainDetails({ markdown }: { markdown: string }) {
  return <p className="text-sm wrap-anywhere whitespace-pre-wrap">{markdown}</p>
}
