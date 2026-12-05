// @vitest-environment happy-dom
/**
 * "Go to portal" mints a one-time sign-in link only when the host can receive
 * it now. Otherwise it opens the plain sign-in page, so the button never does
 * nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IntlProvider } from 'react-intl'
import type { ComponentProps } from 'react'

const bridge = vi.hoisted(() => ({
  sendToHost: vi.fn(),
  canDeliverUserData: vi.fn(() => true),
}))
const widgetAuth = vi.hoisted(() => ({
  getWidgetAuthHeaders: () => ({}),
  generateOneTimeToken: vi.fn(async () => 'ott_1'),
}))

vi.mock('../widget-auth-provider', () => ({
  useWidgetAuth: () => ({
    user: { name: 'Ada Example', email: 'ada@example.com', avatarUrl: null },
    isIdentified: true,
    hmacRequired: true,
    canPortalHandoff: true,
    closeWidget: vi.fn(),
    sessionVersion: 1,
  }),
}))
vi.mock('../use-messenger-unread', () => ({
  useMessengerUnread: () => 0,
  useMessengerUnreadState: () => ({ total: 0, newestReplyId: null }),
  useRefreshSummaryOnUnreadChange: () => {},
}))
vi.mock('../use-changelog-unread', () => ({
  useChangelogUnread: () => ({
    unread: 0,
    newest: null,
    announced: { count: 0, newest: null, more: false },
    ready: true,
    more: false,
    markSeen: vi.fn(),
  }),
}))
vi.mock('../reply-preview', () => ({
  useUnreadReplies: () => ({ ready: true, data: null }),
  useReplyPreviewAnnouncement: () => {},
}))
vi.mock('../use-ticket-stage-badge', () => ({
  useTicketStageBadge: () => ({ unread: 0, hasTickets: false }),
}))
vi.mock('@/lib/client/widget-bridge', () => bridge)
vi.mock('@/lib/client/widget-auth', () => widgetAuth)
vi.mock('@/components/shared/user-stats', () => ({ UserStatsBar: () => null }))

import { WidgetShell } from '../widget-shell'

function renderShell(props: Partial<ComponentProps<typeof WidgetShell>> = {}) {
  render(
    <IntlProvider locale="en">
      <WidgetShell
        orgSlug="acme"
        activeTab="home"
        onTabChange={() => {}}
        enabledTabs={{ feedback: true, changelog: true }}
        portalAccess={{ isPrivate: true, widgetSignIn: true }}
        portalOrigin="https://portal.example"
        {...props}
      >
        home
      </WidgetShell>
    </IntlProvider>
  )
}

function clickPortal() {
  renderShell()
  fireEvent.click(screen.getByRole('button', { name: 'Go to portal' }))
}

describe('WidgetShell portal CTA', () => {
  beforeEach(() => {
    bridge.sendToHost.mockClear()
    widgetAuth.generateOneTimeToken.mockClear()
  })

  it.each([
    { activeTab: 'feedback' as const },
    { activeTab: 'home' as const, onBack: vi.fn(), hideTabBar: true },
  ])('keeps Portal off other tabs and detail views when Home is available', (props) => {
    renderShell(props)
    fireEvent.click(screen.getByRole('button', { name: 'User menu' }))
    expect(screen.queryByRole('button', { name: 'Go to portal' })).toBeNull()
  })

  it.each([
    { feedback: true },
    { feedback: true, changelog: true, home: false },
    { feedback: true, tickets: true },
  ])(
    'opens the portal from the avatar menu when the visitor has no Home tab',
    async (enabledTabs) => {
      bridge.canDeliverUserData.mockReturnValue(true)
      renderShell({ activeTab: 'feedback', enabledTabs })
      expect(screen.queryByRole('button', { name: 'Go to portal' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'User menu' }))
      fireEvent.click(screen.getByRole('button', { name: 'Go to portal' }))
      expect(screen.getByRole('button', { name: 'User menu' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await waitFor(() =>
        expect(bridge.sendToHost).toHaveBeenCalledWith({
          type: 'quackback:navigate',
          url: 'https://portal.example/auth/widget-handoff?ott=ott_1',
        })
      )
    }
  )

  it('omits the avatar menu action when widget sign-in is disabled', () => {
    renderShell({
      activeTab: 'feedback',
      enabledTabs: { feedback: true },
      portalAccess: { isPrivate: true, widgetSignIn: false },
    })
    fireEvent.click(screen.getByRole('button', { name: 'User menu' }))
    expect(screen.queryByRole('button', { name: 'Go to portal' })).toBeNull()
  })

  it('sends the one-time sign-in link when the host can receive it', async () => {
    bridge.canDeliverUserData.mockReturnValue(true)
    clickPortal()
    await waitFor(() =>
      expect(bridge.sendToHost).toHaveBeenCalledWith({
        type: 'quackback:navigate',
        url: 'https://portal.example/auth/widget-handoff?ott=ott_1',
      })
    )
  })

  it('opens the plain sign-in page, minting nothing, when the host cannot receive it yet', async () => {
    bridge.canDeliverUserData.mockReturnValue(false)
    clickPortal()
    await waitFor(() =>
      expect(bridge.sendToHost).toHaveBeenCalledWith({
        type: 'quackback:navigate',
        url: 'https://portal.example/?auth=signin',
      })
    )
    expect(widgetAuth.generateOneTimeToken).not.toHaveBeenCalled()
  })

  it('falls back to the plain sign-in page when the host became unreachable during the mint', async () => {
    bridge.canDeliverUserData.mockReturnValueOnce(true).mockReturnValue(false)
    clickPortal()
    await waitFor(() =>
      expect(bridge.sendToHost).toHaveBeenCalledWith({
        type: 'quackback:navigate',
        url: 'https://portal.example/?auth=signin',
      })
    )
    expect(widgetAuth.generateOneTimeToken).toHaveBeenCalledTimes(1)
    expect(bridge.sendToHost).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: expect.stringContaining('ott=') })
    )
  })
})
