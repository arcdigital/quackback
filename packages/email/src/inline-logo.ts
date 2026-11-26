import { cloneElement, isValidElement, type ComponentProps, type ReactElement } from 'react'
import { EmailLayout, headerMarkOf } from './templates/email-layout'
import { DEFAULT_LOGO_URL } from './templates/shared-styles'
import type { EmailBranding } from './branding'
import { currentEmailScope } from './preview'
import { MAX_EMAIL_ATTACHMENT_BYTES, type EmailAttachment } from './attachment'

type LoadLogo = (url: string) => Promise<EmailAttachment | null>
let loadLogo: LoadLogo | undefined
export function setEmailLogoResolver(resolver: LoadLogo | undefined) {
  loadLogo = resolver
}

export async function embedWorkspaceLogo(
  react: ReactElement,
  branding: EmailBranding,
  brandingRemoved: boolean,
  attachments?: EmailAttachment[]
) {
  const original = { react, attachments }
  // A browser preview has no MIME parts from which to resolve a cid: URL.
  if (
    !loadLogo ||
    currentEmailScope()?.mode === 'preview' ||
    react.type !== EmailLayout ||
    !isValidElement<ComponentProps<typeof EmailLayout>>(react)
  )
    return original

  const mark = headerMarkOf(react.props.logoUrl, branding, brandingRemoved)
  if (mark.kind === 'name' || mark.kind === 'none' || mark.src === DEFAULT_LOGO_URL) return original
  const logo = await loadLogo(mark.src).catch(() => null)
  if (
    !logo ||
    logo.content.length +
      (attachments ?? []).reduce((size, file) => size + file.content.length, 0) >
      MAX_EMAIL_ATTACHMENT_BYTES
  )
    return original

  const contentId = 'workspace-logo@quackback'
  return {
    react: cloneElement(react, { inlineHeaderMark: { ...mark, src: 'cid:' + contentId } }),
    attachments: [...(attachments ?? []), { ...logo, contentId }],
  }
}
