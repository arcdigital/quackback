import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { FormattedMessage, useIntl } from 'react-intl'
import { ScrollArea } from '@/components/ui/scroll-area'
import { contentPreview } from '@/lib/shared/utils/string'
import { cn } from '@/lib/shared/utils'
import {
  WidgetChangelogCategory,
  shouldClearUnavailableChangelogCategory,
  widgetChangelogLabelsQuery,
  widgetChangelogListQuery,
} from './widget-changelog-query'
import { useWidgetAuth } from './widget-auth-provider'
import { useInfiniteScroll } from '@/lib/client/hooks/use-infinite-scroll'
import { useHostShown } from '@/lib/client/hooks/use-host-shown'
import { getChangelogSeenAt, markChangelogSeen } from './changelog-unread'
import { seenScope } from './seen-scope'
import { NewspaperIcon } from '@heroicons/react/24/outline'
import type { ChangelogCategoryId } from '@quackback/ids'
import { WidgetChangelogListSkeleton, WidgetChangelogMoreSkeleton } from './widget-skeletons'
import { ChangelogMetaRow } from './widget-changelog-meta'
import { Written } from '@/components/shared/written'
import {
  ChangelogLanguageLabel,
  changelogContentLang,
} from '@/components/shared/changelog-language'

interface WidgetChangelogProps {
  /** Team label for the "From {team}" subline; omitted when unknown. */
  teamName?: string | null
  onEntrySelect?: (entryId: string) => void
}

/**
 * Where the visitor was in the list when they left it. The view unmounts on
 * every push into an entry (the transition remounts it), so the scroll offset
 * and active filter live at module scope and are restored on the next mount —
 * the same "pick up where you left off" the kept-mounted Feedback view gets
 * for free. Module state is per iframe, i.e. per widget session.
 */
const lastVisit: {
  scrollTop: number
  categoryId: ChangelogCategoryId | null
  /** Each person's seen marker as it stood when the list first had data for
   *  them this session. Lives here, not in the component, because opening an
   *  entry unmounts the list and the marker has advanced by then; kept per
   *  person so switching to someone else and back keeps the first one's view. */
  seenBaselines: Map<string, string | null>
} = {
  scrollTop: 0,
  categoryId: null,
  seenBaselines: new Map(),
}

export function WidgetChangelog({ teamName, onEntrySelect }: WidgetChangelogProps) {
  const fixedCategoryId = useContext(WidgetChangelogCategory)
  const [activeCategoryId, setActiveCategoryId] = useState<ChangelogCategoryId | null>(
    lastVisit.categoryId
  )
  const { locale } = useIntl()
  const { sessionVersion, user, identityResolved } = useWidgetAuth()
  // Wait until identify settles before advancing a person's seen marker.
  const scope = seenScope(user, identityResolved, fixedCategoryId)
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useInfiniteQuery(
    widgetChangelogListQuery(
      sessionVersion,
      locale,
      fixedCategoryId ?? activeCategoryId ?? undefined
    )
  )
  const { data: categories } = useQuery({
    ...widgetChangelogLabelsQuery(sessionVersion),
    enabled: !fixedCategoryId,
  })
  useEffect(() => {
    lastVisit.categoryId = activeCategoryId
  }, [activeCategoryId])

  const entries = data?.pages.flatMap((page) => page.items) ?? []

  // The launcher badge counted unread entries; the list should show which.
  // Capture each person's seen marker once per session, when the list first
  // has data and before the effect below advances it, so "New" holds across
  // detail round-trips and not just this mount.
  if (data && scope !== null && !lastVisit.seenBaselines.has(scope)) {
    lastVisit.seenBaselines.set(scope, getChangelogSeenAt(scope))
  }
  const seenBaseline = scope === null ? null : lastVisit.seenBaselines.get(scope)
  const baseline = seenBaseline ? new Date(seenBaseline).getTime() : null
  const isNew = (publishedAt: string) =>
    baseline !== null && new Date(publishedAt).getTime() > baseline

  // Entries on screen are seen: advance the visitor's marker to the newest
  // VISIBLE entry so the launcher badge clears. The list is newest-first, so
  // the first entry carries the max publishedAt. Under a restored category
  // filter a newer entry from another category is not on screen, so it must
  // keep its badge (the marker only ever moves forward, so this is safe).
  // A closed widget keeps this list mounted but nobody is reading it: an entry
  // published meanwhile keeps its badge until the panel is shown again.
  const hostShown = useHostShown()
  useEffect(() => {
    if (!hostShown || scope === null) return
    const newest = entries[0]?.publishedAt
    if (newest) markChangelogSeen(scope, newest)
  }, [entries, hostShown, scope])

  const sentinelRef = useInfiniteScroll({
    hasMore: hasNextPage ?? false,
    isFetching: isFetchingNextPage,
    onLoadMore: fetchNextPage,
  })

  useEffect(() => {
    if (shouldClearUnavailableChangelogCategory(activeCategoryId, categories, sessionVersion))
      setActiveCategoryId(null)
  }, [activeCategoryId, categories, sessionVersion])

  // Scroll restore: put the viewport back where it was once the (cached) list
  // has painted, then track every scroll so the next visit can do the same.
  const viewportRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el || isLoading) return
    if (lastVisit.scrollTop > 0) el.scrollTop = lastVisit.scrollTop
    const onScroll = () => {
      lastVisit.scrollTop = el.scrollTop
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [isLoading])

  if (isLoading) {
    return <WidgetChangelogListSkeleton />
  }

  if (entries.length === 0 && (!activeCategoryId || fixedCategoryId)) {
    return (
      <div className="flex flex-col h-full items-center justify-center py-10 text-center px-4">
        <NewspaperIcon className="w-8 h-8 text-muted-foreground/30 mb-2" />
        <p className="text-sm font-medium text-muted-foreground/70">
          <FormattedMessage id="widget.changelog.empty" defaultMessage="No updates yet" />
        </p>
        <p className="text-xs text-muted-foreground/50 mt-0.5">
          <FormattedMessage
            id="widget.changelog.emptyHint"
            defaultMessage="Check back soon for the latest product updates."
          />
        </p>
      </div>
    )
  }

  return (
    <ScrollArea
      scrollBarClassName="w-1.5"
      className="flex-1 min-h-0 h-full"
      viewportRef={viewportRef}
    >
      <div className="px-3 pt-2 pb-3">
        <header className="px-1 pb-2">
          <h2 className="text-base font-semibold text-foreground">
            <FormattedMessage id="widget.changelog.latest" defaultMessage="Latest" />
          </h2>
          {teamName && (
            <p className="text-xs text-muted-foreground">
              <FormattedMessage
                id="widget.changelog.latestFrom"
                defaultMessage="From {team}"
                values={{ team: <Written>{teamName}</Written> }}
              />
            </p>
          )}
        </header>

        {!fixedCategoryId && !!categories?.length && (
          <div className="mb-2 flex flex-wrap gap-1 px-1">
            <button
              type="button"
              onClick={() => setActiveCategoryId(null)}
              aria-pressed={activeCategoryId === null}
              className={cn(
                'rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors',
                activeCategoryId === null
                  ? 'bg-foreground text-background'
                  : 'bg-muted text-muted-foreground hover:bg-muted/70'
              )}
            >
              <FormattedMessage id="widget.changelog.filter.all" defaultMessage="All" />
            </button>
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() => setActiveCategoryId(category.id)}
                aria-pressed={activeCategoryId === category.id}
                className="written rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors"
                style={{
                  backgroundColor:
                    activeCategoryId === category.id ? category.color : category.color + '1a',
                  color: activeCategoryId === category.id ? '#fff' : category.color,
                }}
              >
                {category.name}
              </button>
            ))}
          </div>
        )}

        {entries.length === 0 ? (
          <p className="px-1 py-6 text-center text-xs text-muted-foreground">
            <FormattedMessage
              id="widget.changelog.emptyFiltered"
              defaultMessage="No updates in this category yet"
            />
          </p>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => onEntrySelect?.(entry.id)}
                className="w-full text-start rounded-xl border border-border/50 bg-card hover:bg-muted/30 transition-colors px-3.5 py-3 cursor-pointer"
              >
                <ChangelogMetaRow
                  publishedAt={entry.publishedAt}
                  categories={entry.categories}
                  isNew={isNew(entry.publishedAt)}
                  className="mb-1"
                />
                <div {...changelogContentLang(entry.locale)}>
                  <h3 className="text-sm font-semibold text-foreground line-clamp-2 leading-snug">
                    {entry.title}
                  </h3>
                  <p className="text-xs text-muted-foreground/70 mt-1 line-clamp-2 leading-relaxed">
                    {contentPreview(entry.content, 120)}
                  </p>
                </div>
                {entry.fellBack && (
                  <ChangelogLanguageLabel locale={entry.locale} className="mt-1.5" />
                )}
              </button>
            ))}
          </div>
        )}

        {hasNextPage && (
          <div ref={sentinelRef} className="min-h-4">
            {isFetchingNextPage && <WidgetChangelogMoreSkeleton />}
          </div>
        )}
      </div>
    </ScrollArea>
  )
}
