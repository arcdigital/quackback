import { describe, it, expect } from 'vitest'
import {
  buildIntegrationTargets,
  integrationResolver,
  type CachedMapping,
} from '../resolvers/integration.resolver'
import { boardIdsFromEvent } from '../resolvers/webhook.resolver'
import type { DomainEvent } from '../envelope'
import { STATUS_NOTICE_EVENT_TYPES } from '@/lib/server/integrations/chat-status-notice'
function mapping(over: Partial<CachedMapping> = {}): CachedMapping {
  return {
    eventType: 'post.created',
    integrationType: 'slack',
    integrationId: 'integration-test',
    integrationConfig: {},
    actionConfig: { channelId: 'C1' },
    filters: null,
    ...over,
  }
}
describe('integration routing', () => {
  it('queues only the connection reference, never cached credentials or configuration', () => {
    const target = buildIntegrationTargets(
      [
        mapping({
          integrationConfig: {
            accessToken: 'old-secret',
            webhookSecret: 'secret',
            siteUrl: 'old-site',
          },
        }),
      ],
      'post.created',
      []
    )
    expect(target).toEqual([
      { type: 'slack', target: { channelId: 'C1' }, config: { integrationId: 'integration-test' } },
    ])
  })
  it('deduplicates the same destination without dropping another channel', () => {
    expect(
      buildIntegrationTargets(
        [mapping(), mapping(), mapping({ actionConfig: { channelId: 'C2' } })],
        'post.created',
        []
      )
    ).toHaveLength(2)
  })
  it('revalidates configured board filters', () => {
    const m = mapping({ filters: { boardIds: ['board_a'] } })
    expect(buildIntegrationTargets([m], 'post.created', ['board_b'])).toHaveLength(0)
    expect(buildIntegrationTargets([m], 'post.created', ['board_a'])).toHaveLength(1)
  })
  it('routes each Slack changelog once to channels matching any selected category', () => {
    const eventType = 'changelog.published'
    const selected = mapping({
      eventType,
      filters: { changelogCategoryIds: ['changelog_category_sensor', 'changelog_category_cloud'] },
    })
    const other = mapping({
      eventType,
      actionConfig: { channelId: 'C2' },
      filters: { changelogCategoryIds: ['changelog_category_other'] },
    })
    const all = mapping({ eventType, actionConfig: { channelId: 'C3' } })
    const discord = { ...other, integrationType: 'discord' }
    const targets = (ids: string[]) =>
      buildIntegrationTargets([selected, selected, other, all, discord], eventType, [], ids).map(
        (t) => [t.type, (t.target as { channelId: string }).channelId]
      )
    expect(targets(['changelog_category_cloud'])).toEqual([
      ['slack', 'C1'],
      ['slack', 'C3'],
      ['discord', 'C2'],
    ])
    expect(targets(['changelog_category_cloud', 'changelog_category_sensor'])).toEqual(
      targets(['changelog_category_cloud'])
    )
    expect(targets([])).toEqual([
      ['slack', 'C3'],
      ['discord', 'C2'],
    ])
    expect(
      buildIntegrationTargets([{ ...selected, eventType: 'post.created' }], 'post.created', [])
    ).toHaveLength(1)
  })

  it('rejects targets without a destination or a connection identity', () => {
    expect(
      buildIntegrationTargets(
        [mapping({ actionConfig: {}, integrationConfig: {} })],
        'post.created',
        []
      )
    ).toHaveLength(0)
    expect(
      buildIntegrationTargets([mapping({ integrationId: '' })], 'post.created', [])
    ).toHaveLength(0)
  })
  it('ignores mappings for another event', () => {
    expect(
      buildIntegrationTargets([mapping({ eventType: 'comment.created' })], 'post.created', [])
    ).toHaveLength(0)
  })
})

describe('status page events', () => {
  it.each(STATUS_NOTICE_EVENT_TYPES)('%s can be routed to a chat channel', (type) => {
    expect(integrationResolver.interestedIn(type)).toBe(true)
    expect(buildIntegrationTargets([mapping({ eventType: type })], type, [])).toHaveLength(1)
  })

  it('reach a channel with a board filter, since they carry no board', () => {
    const event = {
      type: 'status.incident_created',
      payload: { incident: { id: 'status_incident_1', componentIds: [] } },
    } as unknown as DomainEvent
    const boardIds = boardIdsFromEvent(event)
    expect(boardIds).toEqual([])
    const m = mapping({ eventType: 'status.incident_created', filters: { boardIds: ['board_a'] } })
    expect(buildIntegrationTargets([m], 'status.incident_created', boardIds)).toHaveLength(1)
  })
})
