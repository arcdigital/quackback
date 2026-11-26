import {
  db,
  and,
  eq,
  integrations,
  notExists,
  integrationSyncOperations,
  postExternalLinks,
  posts,
} from '@/lib/server/db'
import type { PostId, PostExternalLinkId } from '@quackback/ids'
import type { Actor } from '@/lib/server/policy/types'
import { can } from '@/lib/server/policy/authorize'
import { PERMISSIONS } from '@/lib/shared/permissions'
import { ForbiddenError, ConflictError, NotFoundError, ValidationError } from '@/lib/shared/errors'
import { syncSourceForActor } from '@/lib/server/integrations/sync/eligibility'
import { getActiveTrackerIntegration } from '../tickets/ticket-external-links.service'
import { getIntegrationAuth } from '@/lib/server/integrations/token-refresh'
import {
  getJiraIssueStatus,
  jiraIssues,
  type JiraIssueStatus,
} from '@/integrations/jira/server/issues'
import { matchesJiraProject } from '@/integrations/jira/server/project-scope'
import { isoTimestamp } from '@/lib/server/integrations/inbound-time'
import { queueSyncOperation } from '@/lib/server/integrations/sync/ledger'
import {
  syncDestination,
  installationIdentity,
  syncHash,
  syncOperationKey,
} from '@/lib/server/integrations/sync/identity'
import { getIntegration } from '@/lib/server/integrations'

function destination(config: Record<string, unknown>) {
  return syncDestination({ channelId: config.channelId }, config, getIntegration('jira'))
}

async function requireJiraPost(postId: PostId, actor: Actor) {
  if (!can(actor, PERMISSIONS.POST_EDIT))
    throw new ForbiddenError('FORBIDDEN', 'Editing posts is required')
  if (
    !actor.principalId ||
    !(await syncSourceForActor({ sourceType: 'post', sourceId: postId }, actor))
  )
    throw new NotFoundError('POST_NOT_FOUND', 'Post not found')
  return actor.principalId
}

export async function getJiraPostPanel(postId: PostId, actor: Actor) {
  await requireJiraPost(postId, actor)
  const connection = await getActiveTrackerIntegration('jira')
  const available = Boolean(
    connection?.config.siteUrl && connection.config.cloudId && connection.config.channelId
  )
  const siteUrl =
    typeof connection?.config.siteUrl === 'string'
      ? connection.config.siteUrl.replace(/\/$/, '')
      : null
  const key = connection && {
    installation: installationIdentity(connection),
    destination: destination(connection.config),
    kind: 'create',
    sourceType: 'post',
    sourceId: postId,
  }
  const [links, operation] = await Promise.all([
    db.query.postExternalLinks.findMany({
      where: and(
        eq(postExternalLinks.postId, postId),
        eq(postExternalLinks.integrationType, 'jira'),
        eq(postExternalLinks.status, 'active')
      ),
      columns: {
        id: true,
        externalId: true,
        externalUrl: true,
        integrationId: true,
        syncScope: true,
      },
    }),
    key
      ? db.query.integrationSyncOperations.findFirst({
          where: eq(integrationSyncOperations.operationKey, syncOperationKey(key)),
          columns: { state: true },
        })
      : undefined,
  ])
  return {
    available,
    state: operation?.state ?? null,
    links: links.map(({ syncScope, integrationId, ...link }) => ({
      ...link,
      canVerify:
        syncScope === '' &&
        integrationId === connection?.id &&
        !!siteUrl &&
        link.externalUrl === `${siteUrl}/browse/${link.externalId}`,
      syncEnabled:
        !!key &&
        syncScope === key.installation + ':' + syncHash(key.destination) &&
        connection?.config.statusSyncEnabled === true,
    })),
  }
}

export async function unlinkJiraPost(postId: PostId, actor: Actor, linkId: PostExternalLinkId) {
  await requireJiraPost(postId, actor)
  await db
    .delete(postExternalLinks)
    .where(
      and(
        eq(postExternalLinks.id, linkId),
        eq(postExternalLinks.postId, postId),
        eq(postExternalLinks.integrationType, 'jira')
      )
    )
  return 'unlinked'
}

export async function actOnJiraPost(postId: PostId, actor: Actor, issueRef?: string) {
  const requestedBy = await requireJiraPost(postId, actor)
  const source = { sourceType: 'post', sourceId: postId }
  const connection = await getActiveTrackerIntegration('jira')
  const config = connection?.config ?? {}
  if (!connection || !config.channelId || !config.siteUrl || !config.cloudId)
    throw new ValidationError('JIRA_UNCONFIGURED', 'Connect Jira and select a project first')
  const installation = installationIdentity(connection)
  const target = destination(config)
  const scope = installation + ':' + syncHash(target)
  let ref: ReturnType<NonNullable<typeof jiraIssues.parseRef>> = null
  let issue: JiraIssueStatus | null = null
  if (issueRef !== undefined) {
    ref = jiraIssues.parseRef!(issueRef, config)
    if (!ref) throw new ValidationError('INVALID_ISSUE', 'Enter a Jira issue key or URL')
    const auth = await getIntegrationAuth(connection.id)
    if (
      auth.installation !== installation ||
      syncHash(destination(auth.config)) !== syncHash(target)
    )
      throw new ConflictError('CONNECTION_CHANGED', 'Jira connection changed')
    const { cloudId } = auth.config
    issue =
      typeof cloudId === 'string' && cloudId && auth.accessToken
        ? await getJiraIssueStatus(auth.accessToken, cloudId, ref.externalId)
        : null
    if (
      !issue?.status ||
      issue.key?.toUpperCase() !== ref.externalId ||
      !isoTimestamp(issue.updated) ||
      !matchesJiraProject(auth.config, issue)
    )
      throw new ValidationError('INVALID_ISSUE', 'Issue unavailable in the connected Jira project')
  }
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(integrations)
      .where(eq(integrations.id, connection.id))
      .for('share')
    if (
      !current ||
      current.status !== 'active' ||
      installationIdentity(current) !== installation ||
      (issue && !matchesJiraProject(current.config, issue)) ||
      scope !== installation + ':' + syncHash(destination(current.config ?? {}))
    )
      throw new ConflictError('CONNECTION_CHANGED', 'Jira connection changed')
    const [post] = await tx.select().from(posts).where(eq(posts.id, postId)).for('share')
    if (!post || post.deletedAt || post.moderationState !== 'published')
      throw new ValidationError('POST_NOT_PUBLISHED', 'Only published posts can be linked to Jira')
    if (ref) {
      // Reuse the original association only when its stored site and issue match
      // the issue verified above. A different installation's reference stays historical.
      const verifiedUrl = jiraIssues.parseRef!(ref.externalId, config)?.externalUrl
      if (verifiedUrl) {
        const sameIssue = and(
          eq(postExternalLinks.postId, postId),
          eq(postExternalLinks.integrationType, 'jira'),
          eq(postExternalLinks.externalId, ref.externalId)
        )
        const [adopted] = await tx
          .update(postExternalLinks)
          .set({
            syncScope: scope,
            remoteState: null,
            remoteStateAt: null,
          })
          .where(
            and(
              sameIssue,
              eq(postExternalLinks.integrationId, connection.id),
              eq(postExternalLinks.externalUrl, verifiedUrl),
              eq(postExternalLinks.status, 'active'),
              eq(postExternalLinks.syncScope, ''),
              notExists(
                tx
                  .select({ id: postExternalLinks.id })
                  .from(postExternalLinks)
                  .where(and(sameIssue, eq(postExternalLinks.syncScope, scope)))
              )
            )
          )
          .returning({ id: postExternalLinks.id })
        if (adopted) return 'linked'
      }
      await tx
        .insert(postExternalLinks)
        .values({
          postId,
          integrationId: connection.id,
          integrationType: 'jira',
          syncScope: scope,
          ...ref,
          origin: 'reference',
          createdByPrincipalId: requestedBy,
        })
        .onConflictDoNothing()
      return 'linked'
    }
    const result = await queueSyncOperation(
      {
        operationKey: syncOperationKey({
          installation,
          kind: 'create',
          ...source,
          destination: target,
        }),
        installation,
        kind: 'create',
        ...source,
        destination: target,
        integrationId: connection.id,
        provider: 'jira',
        direction: 'outbound',
        requestedBy,
        payload: { executor: 'jira-post-create', data: {} },
      },
      tx
    )
    return result?.state ?? 'cancelled'
  })
}
