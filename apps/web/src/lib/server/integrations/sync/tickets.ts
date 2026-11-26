import { db, eq, posts, type integrations } from '@/lib/server/db'
import type { PostId, TicketId } from '@quackback/ids'
import { getIntegration } from '../index'
import { getIntegrationAuth } from '../token-refresh'
import { syncDestination, syncHash } from './identity'
import { markSyncDispatched } from './ledger'
import { withSyncTransport } from './transport'
import type { SyncClaim, SyncOutcome } from './types'
import { canDispatchSync } from './eligibility'

export async function executeTrackerCreate(
  claim: SyncClaim,
  integration: typeof integrations.$inferSelect
): Promise<SyncOutcome> {
  const issues = getIntegration(integration.integrationType)?.issues
  if (!issues?.create) return { state: 'cancelled', errorCode: 'installation_changed' }
  const config = (integration.config ?? {}) as Record<string, unknown>
  if (
    syncHash(
      syncDestination(
        { channelId: config.channelId },
        config,
        getIntegration(integration.integrationType)
      )
    ) !== claim.operation.destinationKey
  )
    return { state: 'cancelled', errorCode: 'installation_changed' }
  let data: { title: string; bodyMarkdown: string }
  let postUpdatedAt: Date | undefined
  if (claim.operation.sourceType === 'post') {
    if (integration.integrationType !== 'jira' || !claim.operation.requestedBy)
      return { state: 'cancelled' }
    const post = await db.query.posts.findFirst({
      where: eq(posts.id, claim.operation.sourceId as PostId),
      with: { board: true },
    })
    if (
      !post ||
      !post.board ||
      post.deletedAt ||
      post.board.deletedAt ||
      post.moderationState !== 'published'
    )
      return { state: 'cancelled', errorCode: 'source_unavailable' }
    const { contentJsonToMarkdown } = await import('@/lib/server/markdown-tiptap')
    const { getSectionOrigins } = await import('@/lib/server/domains/settings/section-links')
    const { buildPostUrl } = await import('../message-utils')
    const url = buildPostUrl(await getSectionOrigins(), post.board.slug, post.id)
    data = {
      title: post.title,
      bodyMarkdown: contentJsonToMarkdown(post.contentJson, post.content) + '\n\n' + url,
    }
    postUpdatedAt = post.updatedAt
  } else {
    const { buildTicketIssueData } =
      await import('@/lib/server/domains/tickets/ticket-external-links.service')
    data = await buildTicketIssueData(claim.operation.sourceId as TicketId)
  }
  const credentials = await getIntegrationAuth(integration.id)
  const auth = {
    ...credentials.config,
    ...credentials.secrets,
    accessToken: credentials.accessToken,
  }
  if (
    !(await canDispatchSync(claim.operation, integration, postUpdatedAt)) ||
    !(await markSyncDispatched(claim))
  )
    return { state: 'cancelled' }
  return withSyncTransport(async () => ({
    state: 'succeeded',
    result: { ...(await issues.create!({ auth, ...data })) },
  }))
}
