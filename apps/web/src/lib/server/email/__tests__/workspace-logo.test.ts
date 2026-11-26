import { beforeEach, expect, it, vi } from 'vitest'
import { loadEmailLogo } from '../workspace-logo'

const { settings, getS3Object } = vi.hoisted(() => ({ settings: vi.fn(), getS3Object: vi.fn() }))
vi.mock('@/lib/server/domains/settings/settings.helpers', () => ({ findSettingsCached: settings }))
vi.mock('@/lib/server/storage/s3', () => ({ getS3Object }))
const key = 'logos/employee.png'
const url = 'https://internal.example/api/storage/' + key
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
beforeEach(() => {
  vi.resetAllMocks()
  settings.mockResolvedValue({ logoKey: key })
})

it('reads only the configured logo from storage and uses its actual image type', async () => {
  getS3Object.mockResolvedValue({ body: png })
  expect(await loadEmailLogo('https://external.example/logo.png')).toBeNull()
  expect(await loadEmailLogo('/api/storage/uploads/other.png')).toBeNull()
  expect(getS3Object).not.toHaveBeenCalled()
  expect(await loadEmailLogo(url)).toEqual({
    filename: 'logo.png',
    contentType: 'image/png',
    content: png,
  })
  expect(getS3Object).toHaveBeenCalledWith(key, 'bytes=0-262144')
})

it('allows the portal wordmark only when its display mode is active', async () => {
  settings.mockResolvedValue({ headerLogoKey: key, headerDisplayMode: 'logo_and_name' })
  expect(await loadEmailLogo(url)).toBeNull()
  expect(getS3Object).not.toHaveBeenCalled()
  settings.mockResolvedValue({ headerLogoKey: key, headerDisplayMode: 'custom_logo' })
  getS3Object.mockResolvedValue({ body: png })
  expect((await loadEmailLogo(url))?.content).toEqual(png)
})

it('declines oversized or unsupported images even if their filename is an allowed type', async () => {
  const oversized = new Uint8Array(256 * 1024 + 1)
  oversized.set(png)
  getS3Object
    .mockResolvedValueOnce({ body: oversized })
    .mockResolvedValueOnce({ body: '<svg></svg>' })
  expect(await loadEmailLogo(url)).toBeNull()
  expect(await loadEmailLogo(url)).toBeNull()
})
