import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDbTestFixture, testDb } from '@/lib/server/__tests__/db-test-fixture'
import { account, eq, principal, slackUserLinks, user } from '@/lib/server/db'
import { resolveSlackPrincipal } from '../identity'
import type { WebClient } from '@slack/web-api'

vi.mock('@/lib/server/db', async (original) => ({
  ...(await original<typeof import('@/lib/server/db')>()),
  db: (await import('@/lib/server/__tests__/db-test-fixture')).testDb,
}))

const fixture = await createDbTestFixture()
describe.skipIf(!fixture.available)('trusted Slack employee profiles', () => {
  beforeEach(fixture.begin)
  afterEach(fixture.rollback)
  afterAll(fixture.close)

  it.each(['member', 'user'] as const)(
    'verifies a matching %s account and preserves its role',
    async (role) => {
      const email = randomUUID() + '@example.test'
      const [employee] = await testDb
        .insert(user)
        .values({ email, name: 'Employee', emailVerified: false })
        .returning()
      const [person] = await testDb
        .insert(principal)
        .values({ type: 'user', role, userId: employee.id, createdAt: new Date() })
        .returning()
      await testDb.insert(account).values({
        userId: employee.id,
        accountId: employee.id,
        providerId: 'credential',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      const slackUser = randomUUID()
      const client = {
        users: {
          info: vi.fn().mockResolvedValue({
            ok: true,
            user: { id: slackUser, team_id: 'TEAM', profile: { email: email.toUpperCase() } },
          }),
        },
      } as unknown as Pick<WebClient, 'users'>
      const resolved = await resolveSlackPrincipal('TEAM', slackUser, client)
      const local = await testDb.query.user.findFirst({ where: eq(user.id, employee.id) })
      expect(local?.emailVerified).toBe(true)
      const previous = await testDb.query.account.findFirst({
        where: eq(account.userId, employee.id),
      })
      expect(Boolean(previous)).toBe(role === 'member')
      const link = await testDb.query.slackUserLinks.findFirst({
        where: eq(slackUserLinks.slackUserId, slackUser),
      })
      if (role === 'member') {
        expect(resolved?.id).toBe(person.id)
        expect(link?.principalId).toBe(person.id)
      } else {
        expect(resolved).toBeNull()
        expect(link).toBeUndefined()
      }
    }
  )
})
