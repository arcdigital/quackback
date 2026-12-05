// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
  type AnyRoute,
} from '@tanstack/react-router'
import { IntlProvider } from 'react-intl'
import { createId } from '@quackback/ids'
import { Route as changelogRoute } from '@/routes/_portal/changelog.index'

// The public changelog list renders an empty state when there are no entries.
// We mock the infinite query (entries) and the plain query (category filter
// chips) so the component takes the empty branch without a live data layer
// or a QueryClientProvider.
const mockUseInfiniteQuery = vi.fn()
const mockUseQuery = vi.fn()
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useInfiniteQuery: (options: unknown) => mockUseInfiniteQuery(options),
    useQuery: () => mockUseQuery(),
  }
})

// The reader's language comes from the router context, which this render has none of.
vi.mock('@/lib/client/hooks/use-root-context', () => ({
  useVisitorLocale: () => 'fr',
  useSessionContext: () => null,
}))

import { ChangelogListPublic } from '../changelog-list-public'

function emptyEntries() {
  mockUseInfiniteQuery.mockReturnValue({
    data: { pages: [{ items: [] }] },
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isLoading: false,
  })
}

describe('ChangelogListPublic empty state', () => {
  it('renders the localized empty-state copy instead of hardcoded English', () => {
    emptyEntries()
    mockUseQuery.mockReturnValue({ data: [] })
    const messages = {
      'portal.changelog.empty.title': 'Aucune actualité pour le moment',
      'portal.changelog.empty.description': 'Revenez bientôt pour les dernières nouveautés.',
    }
    render(
      <IntlProvider locale="fr" defaultLocale="en" messages={messages}>
        <ChangelogListPublic onCategoryChange={vi.fn()} />
      </IntlProvider>
    )

    expect(screen.getByText('Aucune actualité pour le moment')).toBeInTheDocument()
    expect(screen.getByText('Revenez bientôt pour les dernières nouveautés.')).toBeInTheDocument()
    expect(screen.queryByText('No updates yet')).not.toBeInTheDocument()
  })
})

it('uses the category ID from a shared URL, writes chip selections, and restores them on Back', async () => {
  emptyEntries()
  const launchpad = createId('changelog_category')
  const tools = createId('changelog_category')
  mockUseQuery.mockReturnValue({
    data: [
      { id: launchpad, name: 'Launchpad', color: '#000000' },
      { id: tools, name: 'Tools', color: '#000000' },
    ],
  })
  const root = createRootRoute()
  const route = changelogRoute.update({
    id: '/changelog/',
    path: '/changelog/',
    getParentRoute: () => root,
  } as never) as unknown as AnyRoute
  const history = createMemoryHistory({
    initialEntries: [`/changelog?category=${launchpad}&ref=slack`],
  })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  await router.load()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider locale="en">
        <RouterProvider router={router} />
      </IntlProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByRole('button', { name: 'Launchpad', pressed: true })).toBeVisible()
  expect(mockUseInfiniteQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      queryKey: ['changelogs', 'public', 'list', 'fr', launchpad],
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tools' }))
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({ category: tools, ref: 'slack' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  await waitFor(() => expect(history.location.search).toBe('?ref=slack'))
  await act(() => history.back())
  expect(await screen.findByRole('button', { name: 'Tools', pressed: true })).toBeVisible()
})
