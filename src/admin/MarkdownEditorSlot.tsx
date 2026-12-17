import { createContext, lazy, use, type ComponentType, type ReactNode } from 'react'
import { createClientOnlyFn } from '@tanstack/react-start'
import type { MarkdownEditorProps } from './MarkdownEditor.client'

// Client only (CodeMirror needs the DOM); the admin is client rendered anyway, and this keeps it out of the server build.
const loadEditor = createClientOnlyFn(() => import('./MarkdownEditor.client'))
const LazyMarkdownEditor = lazy(loadEditor)

const MarkdownEditorContext = createContext<ComponentType<MarkdownEditorProps> | null>(null)

/** Replaces CodeMirror in jsdom tests through React context instead of mocking the lazy module. */
export const MarkdownEditorProvider = ({ component, children }: { readonly component: ComponentType<MarkdownEditorProps>; readonly children: ReactNode }) => (
  <MarkdownEditorContext.Provider value={component}>{children}</MarkdownEditorContext.Provider>
)

export const MarkdownEditor = (props: MarkdownEditorProps) => {
  const Editor = use(MarkdownEditorContext) ?? LazyMarkdownEditor
  return <Editor {...props} />
}
