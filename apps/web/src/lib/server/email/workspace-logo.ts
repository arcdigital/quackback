import { findSettingsCached } from '@/lib/server/domains/settings/settings.helpers'
import { sniffImageMime } from '@/lib/server/content/magic-bytes'
import { storedAssetKeyFromSrc } from '@/lib/server/storage/asset-url'
import { getS3Object } from '@/lib/server/storage/s3'
import { readBodyWithLimit } from '@/lib/server/utils/read-body'

const MAX_LOGO_BYTES = 256 * 1024

export async function loadEmailLogo(url: string) {
  const key = storedAssetKeyFromSrc(url)
  if (!key) return null
  const settings = await findSettingsCached()
  if (
    key !== settings?.logoKey &&
    !(settings?.headerDisplayMode === 'custom_logo' && key === settings.headerLogoKey)
  )
    return null

  // One extra byte distinguishes an oversized object from a complete image.
  const object = await getS3Object(key, `bytes=0-${MAX_LOGO_BYTES}`)
  const bytes = await readBodyWithLimit(new Response(object.body), MAX_LOGO_BYTES)
  if (!bytes) return null
  const contentType = sniffImageMime(Buffer.from(bytes))
  if (!contentType || !['image/png', 'image/gif', 'image/jpeg', 'image/webp'].includes(contentType))
    return null
  return { filename: 'logo.' + contentType.slice(6), contentType, content: bytes }
}
