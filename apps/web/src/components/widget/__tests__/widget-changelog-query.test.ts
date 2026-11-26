import { describe, expect, it } from 'vitest'
import { INITIAL_SESSION_VERSION } from '@/lib/client/hooks/use-widget-vote'
import { shouldClearUnavailableChangelogCategory } from '../widget-changelog-query'

describe('shouldClearUnavailableChangelogCategory', () => {
  it('clears a filter only when the current identity has received its visible labels', () => {
    expect(shouldClearUnavailableChangelogCategory('secret', [{ id: 'public' }], 1)).toBe(true)
    expect(shouldClearUnavailableChangelogCategory('public', [{ id: 'public' }], 1)).toBe(false)
    expect(shouldClearUnavailableChangelogCategory(null, [], 1)).toBe(false)
    expect(shouldClearUnavailableChangelogCategory('secret', undefined, 1)).toBe(false)
  })

  it('does not bounce on the anonymous first paint', () => {
    expect(shouldClearUnavailableChangelogCategory('secret', [], INITIAL_SESSION_VERSION)).toBe(
      false
    )
  })
})
