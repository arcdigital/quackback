import { createContext } from 'react'
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import {
  widgetListChangelogCategoriesFn,
  widgetListPublicChangelogsFn,
} from '@/lib/server/functions/widget/changelog'
import { getWidgetAuthHeaders } from '@/lib/client/widget-auth'
import { INITIAL_SESSION_VERSION, widgetQueryKeys } from '@/lib/client/hooks/use-widget-vote'

export const WidgetChangelogCategory = createContext<string | undefined>(undefined)

const STALE_TIME_MEDIUM = 60 * 1000

/** Identity-aware changelog feed for the widget (Bearer + sessionVersion). */
export function widgetChangelogListQuery(
  sessionVersion: number,
  locale: string,
  categoryId?: string
) {
  return infiniteQueryOptions({
    queryKey: categoryId
      ? [...widgetQueryKeys.changelogList.bySession(sessionVersion, locale), categoryId]
      : widgetQueryKeys.changelogList.bySession(sessionVersion, locale),
    queryFn: ({ pageParam }) =>
      widgetListPublicChangelogsFn({
        data: {
          cursor: pageParam,
          limit: 10,
          locale,
          categoryId,
        },
        headers: getWidgetAuthHeaders(),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: STALE_TIME_MEDIUM,
  })
}

/** The labels this widget session may see (Bearer + sessionVersion), for
 *  the filter chips: identifying can reveal a label gated to a segment. */
export function widgetChangelogLabelsQuery(sessionVersion: number) {
  return queryOptions({
    queryKey: widgetQueryKeys.changelogLabels.bySession(sessionVersion),
    queryFn: () => widgetListChangelogCategoriesFn({ headers: getWidgetAuthHeaders() }),
    staleTime: STALE_TIME_MEDIUM,
  })
}

/** Wait for this session's labels before dropping a previously selected category. */
export function shouldClearUnavailableChangelogCategory(
  activeCategoryId: string | null,
  categories: ReadonlyArray<{ id: string }> | undefined,
  sessionVersion: number
) {
  return (
    !!activeCategoryId &&
    sessionVersion !== INITIAL_SESSION_VERSION &&
    !!categories &&
    !categories.some((category) => category.id === activeCategoryId)
  )
}
