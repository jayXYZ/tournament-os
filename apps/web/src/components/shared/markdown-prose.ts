import './markdown-prose.css'

// Shared typography for organizer-authored markdown so the admin editor and
// the public tournament page render identically. Sizing is left to callers;
// `max-w-none` because line length is the parent layout's concern. The editor
// imports this file alone, since it has no use for the Markdown renderer.
export const markdownProseClasses =
  'prose prose-sm prose-neutral dark:prose-invert max-w-none'
