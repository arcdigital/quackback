import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type { PostId, PostExternalLinkId } from '@quackback/ids'
import { requireAuth, policyActorFromAuth } from './auth-helpers'
import { PERMISSIONS } from '@/lib/shared/permissions'

export const getPostJiraPanelFn = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const auth = await requireAuth({ permission: PERMISSIONS.INTEGRATION_MANAGE })
    const { getJiraPostPanel } = await import('@/lib/server/domains/posts/post-jira')
    return getJiraPostPanel(data.id as PostId, await policyActorFromAuth(auth))
  })

export const postJiraActionFn = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('action', [
      z.object({ action: z.literal('create'), id: z.string() }),
      z.object({
        action: z.literal('link'),
        id: z.string(),
        issueRef: z.string().trim().min(1).max(2048),
      }),
      z.object({ action: z.literal('unlink'), id: z.string(), linkId: z.string() }),
    ])
  )
  .handler(async ({ data }) => {
    const auth = await requireAuth({ permission: PERMISSIONS.INTEGRATION_MANAGE })
    const actor = await policyActorFromAuth(auth)
    const { actOnJiraPost, unlinkJiraPost } = await import('@/lib/server/domains/posts/post-jira')
    if (data.action === 'unlink')
      return unlinkJiraPost(data.id as PostId, actor, data.linkId as PostExternalLinkId)
    return actOnJiraPost(
      data.id as PostId,
      actor,
      data.action === 'link' ? data.issueRef : undefined
    )
  })
