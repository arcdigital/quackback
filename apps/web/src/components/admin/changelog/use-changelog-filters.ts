import type { ChangelogCategoryId } from '@quackback/ids'
import { useNavigate } from '@tanstack/react-router'
import { Route } from '@/routes/admin/changelog'
import { useMemo, useCallback } from 'react'
import type { ChangelogSort } from './changelog-filters'

export type ChangelogStatusFilter = 'all' | 'draft' | 'scheduled' | 'published'

export interface ChangelogFilters {
  status: ChangelogStatusFilter
  categoryId?: ChangelogCategoryId
  search?: string
  sort: ChangelogSort
}

export function useChangelogFilters() {
  const navigate = useNavigate()
  const search = Route.useSearch()

  const filters: ChangelogFilters = useMemo(
    () => ({
      status: search.status ?? 'all',
      categoryId: search.categoryId,
      search: search.search,
      sort: search.sort ?? 'newest',
    }),
    [search.categoryId, search.status, search.search, search.sort]
  )

  const setFilters = useCallback(
    (updates: Partial<ChangelogFilters>) => {
      void navigate({
        to: '/admin/changelog',
        search: {
          ...search,
          ...('categoryId' in updates && { categoryId: updates.categoryId }),
          ...('status' in updates && {
            status: updates.status === 'all' ? undefined : updates.status,
          }),
          ...('search' in updates && {
            search: updates.search || undefined,
          }),
          ...('sort' in updates && {
            sort: updates.sort === 'newest' ? undefined : updates.sort,
          }),
        },
        replace: true,
      })
    },
    [navigate, search]
  )

  const clearFilters = useCallback(() => {
    void navigate({
      to: '/admin/changelog',
      search: {},
      replace: true,
    })
  }, [navigate])

  const hasActiveFilters = useMemo(() => {
    return filters.status !== 'all' || !!filters.categoryId
  }, [filters.status, filters.categoryId])

  return {
    filters,
    setFilters,
    clearFilters,
    hasActiveFilters,
  }
}
