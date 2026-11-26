// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { IntlProvider } from 'react-intl'
import { Suspense, useState, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChangelogModal } from '../../entity-modals'

vi.mock('@/lib/client/hooks/use-url-modal', () => ({
  useUrlModal: ({ urlId }: { urlId: string }) => ({ open: true, validatedId: urlId }),
}))
vi.mock('@/components/shared/url-modal-shell', () => ({
  UrlModalShell: ({ children }: { children: ReactNode }) => (
    <Suspense fallback={null}>{children}</Suspense>
  ),
}))
vi.mock('../changelog-modal', () => ({
  ChangelogModalContent: ({ entryId }: { entryId: string }) => {
    const [title, setTitle] = useState(entryId)
    return <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
  },
}))
afterEach(cleanup)

it('switches entries without carrying an unsaved edit from the previous form', async () => {
  const { rerender } = render(<ChangelogModal entryId="first" />, {
    wrapper: ({ children }) => <IntlProvider locale="en">{children}</IntlProvider>,
  })
  const editor = await screen.findByRole('textbox')
  fireEvent.change(editor, { target: { value: 'unsaved' } })
  rerender(<ChangelogModal entryId="second" />)
  expect(await screen.findByDisplayValue('second')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('unsaved')).toBeNull()
})
