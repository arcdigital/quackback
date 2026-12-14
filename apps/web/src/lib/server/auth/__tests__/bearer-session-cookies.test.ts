import { afterEach, expect, it, vi } from 'vitest'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { bearer } from 'better-auth/plugins'
import { bearerSessionCookies } from '../bearer-session-cookies'

afterEach(() => vi.useRealTimers())

it('keeps widget session refresh and expiry out of the portal cookie jar', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const origin = 'https://portal.example'
  const auth = betterAuth({
    baseURL: origin,
    secret: 'test-secret-not-used-for-anything-real',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    session: {
      expiresIn: 7 * 86400,
      updateAge: 86400,
      additionalFields: { scope: { type: 'string', defaultValue: 'dashboard' } },
    },
    plugins: [bearer(), bearerSessionCookies],
  })
  const account = await auth.api.signUpEmail({
    body: { name: 'Teammate', email: 'teammate@example.com', password: 'test-password' },
    returnHeaders: true,
  })
  const cookie = account.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  const { internalAdapter } = await auth.$context
  const widget = await internalAdapter.createSession(
    account.response.user.id,
    false,
    { scope: 'widget' },
    true
  )
  const headers = new Headers({ cookie, authorization: `Bearer ${widget.token}` })

  vi.setSystemTime(Date.now() + 25 * 3600_000)
  const refreshed = await auth.api.getSession({ headers, returnHeaders: true })
  expect(refreshed.response?.session.scope).toBe('widget')
  expect(refreshed.response?.session.expiresAt.getTime()).toBeGreaterThan(
    widget.expiresAt.getTime()
  )
  expect(refreshed.headers.has('set-cookie')).toBe(false)
  expect(refreshed.headers.has('set-auth-token')).toBe(true)

  const portal = await auth.api.getSession({
    headers: new Headers({ cookie }),
    returnHeaders: true,
  })
  expect(portal.response?.session.scope).toBe('dashboard')
  expect(portal.headers.has('set-cookie')).toBe(true)

  await internalAdapter.deleteSession(widget.token)
  const expired = await auth.handler(new Request(origin + '/api/auth/get-session', { headers }))
  expect(await expired.json()).toBeNull()
  expect(expired.headers.has('set-cookie')).toBe(false)
})
