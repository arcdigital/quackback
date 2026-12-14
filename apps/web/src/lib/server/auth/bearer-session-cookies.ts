import type { BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware } from 'better-auth/api'

// Run after bearer() has exposed the refreshed token and before tanstackStartCookies()
// forwards cookies. A widget session read must never replace or expire the portal login.
export const bearerSessionCookies = {
  id: 'bearer-session-cookies',
  hooks: {
    after: [
      {
        matcher: (ctx) =>
          ctx.path === '/get-session' &&
          /^Bearer /i.test(
            ctx.request?.headers.get('authorization') || ctx.headers?.get('authorization') || ''
          ),
        handler: createAuthMiddleware(async (ctx) => {
          ctx.context.responseHeaders?.delete('set-cookie')
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin
