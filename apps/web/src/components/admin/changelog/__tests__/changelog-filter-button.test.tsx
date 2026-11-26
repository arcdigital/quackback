// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { IntlProvider } from 'react-intl'
import { ChangelogFilterButton } from '../changelog-filters'

vi.mock('@/lib/server/functions/changelog-categories', () => ({
  listChangelogCategoriesFn: async () => [{ id: 'release', name: 'Release' }],
}))
afterEach(cleanup)

describe('ChangelogFilterButton', () => {
  it('offers the entry statuses under a Filter control', async () => {
    const onStatusChange = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <IntlProvider locale="en" defaultLocale="en" onError={() => {}}>
          <ChangelogFilterButton
            status="all"
            onStatusChange={onStatusChange}
            onCategoryChange={vi.fn()}
          />
        </IntlProvider>
      </QueryClientProvider>
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Filter' }))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Scheduled' }))
    expect(onStatusChange).toHaveBeenCalledWith('scheduled')
  })
})
