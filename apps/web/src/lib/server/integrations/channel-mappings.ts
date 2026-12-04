import type { IntegrationId } from '@quackback/ids'
import {
  type EventMappingFilters,
  db,
  integrations,
  integrationEventMappings as mappings,
  and,
  eq,
  inArray,
  or,
  sql,
} from '@/lib/server/db'
import type {
  UpdateNotificationChannelInput,
  RemoveNotificationChannelInput,
} from '@/lib/server/functions/integrations'
import { NotFoundError } from '@/lib/shared/errors'

export async function writeChannelMappings(
  data: UpdateNotificationChannelInput | (RemoveNotificationChannelInput & { remove: true })
) {
  const integrationId = data.integrationId as IntegrationId
  const { channelId } = data
  await db.transaction(async (tx) => {
    const [integration] = await tx
      .select({ type: integrations.integrationType, config: integrations.config })
      .from(integrations)
      .where(eq(integrations.id, integrationId))
      .for('update')
    if (!integration) throw new NotFoundError('INTEGRATION_NOT_FOUND', 'Integration not found')
    const channelRows = and(
      eq(mappings.integrationId, integrationId),
      eq(mappings.actionType, 'send_message'),
      or(
        eq(mappings.targetKey, channelId),
        // A legacy chat mapping can inherit its channel from the installation.
        and(
          eq(mappings.targetKey, 'default'),
          sql`coalesce(${mappings.actionConfig}->>'channelId', ${integration.config?.channelId ?? null}::text) = ${channelId}`
        )
      )
    )
    if ('remove' in data) {
      await tx.delete(mappings).where(channelRows)
      return
    }
    const existing = await tx.select().from(mappings).where(channelRows)
    const byEvent = new Map<string, (typeof existing)[number]>()
    for (const row of existing) {
      // A channel-specific mapping takes precedence over its legacy duplicate.
      if (row.targetKey === channelId || !byEvent.has(row.eventType))
        byEvent.set(row.eventType, row)
    }
    const events = new Map([...byEvent].map(([type, row]) => [type, row.enabled]))
    for (const event of data.events) events.set(event.eventType, event.enabled)
    if (events.size === 0) return
    const rows = [...events].map(([eventType, enabled]) => {
      const current = byEvent.get(eventType)
      const filters = { ...current?.filters }
      if (data.boardIds !== undefined) {
        if (data.boardIds?.length) filters.boardIds = data.boardIds
        else delete filters.boardIds
      } else if (!current && existing[0]?.filters?.boardIds?.length) {
        filters.boardIds = existing[0].filters.boardIds
      }
      if (
        eventType === 'changelog.published' &&
        integration.type === 'slack' &&
        data.changelogCategoryIds !== undefined
      ) {
        if (data.changelogCategoryIds?.length)
          filters.changelogCategoryIds = data.changelogCategoryIds
        else delete filters.changelogCategoryIds
      }
      return {
        integrationId,
        targetKey: channelId,
        eventType,
        actionType: 'send_message',
        actionConfig: { ...current?.actionConfig, channelId },
        filters: Object.keys(filters).length ? filters : null,
        enabled,
      }
    })
    await tx
      .insert(mappings)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          mappings.integrationId,
          mappings.eventType,
          mappings.actionType,
          mappings.targetKey,
        ],
        set: {
          enabled: sql`excluded.enabled`,
          filters: sql`excluded.filters`,
          actionConfig: sql`excluded.action_config`,
          updatedAt: new Date(),
        },
      })
    const legacyIds = existing.filter((r) => r.targetKey !== channelId).map((r) => r.id)
    if (legacyIds.length) await tx.delete(mappings).where(inArray(mappings.id, legacyIds))
  })
}

export function slackChangelogMatches(
  provider: string,
  eventType: string,
  filters: EventMappingFilters | null,
  categoryIds: readonly string[]
) {
  const selected = filters?.changelogCategoryIds
  return (
    provider !== 'slack' ||
    eventType !== 'changelog.published' ||
    !selected?.length ||
    selected.some((id) => categoryIds.includes(id))
  )
}
