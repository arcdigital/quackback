import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type { PostId } from '@quackback/ids'
import { PERMISSIONS } from '@/lib/shared/permissions'
import { NotFoundError } from '@/lib/shared/errors'
import { policyActorFromAuth, requireAuth } from './auth-helpers'

export const generatePostSummaryFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const auth = await requireAuth({ permission: PERMISSIONS.POST_EDIT })
    const { db, posts, boards, eq, and, isNull } = await import('@/lib/server/db')
    const { postViewFilter } = await import('@/lib/server/policy/posts')
    const actor = await policyActorFromAuth(auth)
    const [visible] = await db
      .select({ id: posts.id })
      .from(posts)
      .innerJoin(boards, eq(boards.id, posts.boardId))
      .where(
        and(
          eq(posts.id, data.id as PostId),
          isNull(posts.deletedAt),
          isNull(boards.deletedAt),
          postViewFilter(actor)
        )
      )
      .limit(1)
    if (!visible) throw new NotFoundError('POST_NOT_FOUND', 'Post not found')
    const { generateAndSavePostSummary } =
      await import('@/lib/server/domains/summary/summary.service')
    if (!(await generateAndSavePostSummary(data.id as PostId)))
      throw new Error(
        'No summary was generated. Check the workspace AI configuration and try again.'
      )
  })
