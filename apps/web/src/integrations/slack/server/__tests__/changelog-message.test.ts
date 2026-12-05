import { beforeEach, describe, expect, it, vi } from 'vitest'
import { allOnPrimary } from '@/lib/shared/section-links'
import type { ChangelogPublishedEvent } from '@/lib/server/events/types'
import { withSyncTransport } from '@/lib/server/integrations/sync/transport'
import { slackHook } from '../hook'
import type { SlackChangelogDetails } from '../changelog-message'

const { postMessage, upload, read } = vi.hoisted(() => ({
  postMessage: vi.fn(),
  upload: vi.fn(),
  read: vi.fn(),
}))
vi.mock('../client', () => ({
  slackClient: () => ({ chat: { postMessage }, filesUploadV2: upload }),
}))
vi.mock('@/lib/server/config', () => ({
  config: { baseUrl: 'https://help.example.com' },
}))
vi.mock('@/lib/server/storage/s3', async (original) => ({
  ...(await original<typeof import('@/lib/server/storage/s3')>()),
  getS3Object: read,
}))

const rootUrl = 'https://help.example.com'
const links = {
  ...allOnPrimary(rootUrl),
  feedback: 'https://feedback.example.com',
  changelog: 'https://notes.example.com',
}
const release = links.changelog + '/changelog/cl_1'
const date = '2026-12-04T00:00:00.000Z'
const event: ChangelogPublishedEvent = {
  id: 'event_1',
  type: 'changelog.published',
  timestamp: date,
  actor: { type: 'service' },
  data: {
    changelog: {
      id: 'cl_1',
      title: 'Launchpad v0.7.1',
      publishedAt: '2026-12-05T22:06:32.475Z',
      contentPreview: 'Old preview',
      contentHtml: '',
      linkedPostCount: 4,
    },
  },
}
function send(details: Partial<SlackChangelogDetails>) {
  return withSyncTransport(() =>
    slackHook.run(
      event,
      { channelId: 'C1' },
      {
        accessToken: 'test-token',
        rootUrl,
        links,
        integrationId: 'integration_1',
        slackChangelog: { date, markdown: '', featuredImageUrl: null, linkedPosts: [], ...details },
      }
    )
  )
}
beforeEach(() => {
  postMessage.mockReset().mockResolvedValue({ ok: true, ts: '1.0' })
  upload.mockReset().mockResolvedValue({ files: [{ files: [{ id: 'F1' }] }] })
  read.mockReset().mockImplementation(async () => ({
    body: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  }))
})

describe('Slack changelog announcements', () => {
  it('puts the private featured image and inline images in reading order, followed by linked feedback', async () => {
    const src = '/api/storage/changelog/cover?read=secret'
    const notes = '## Improvements\n\n' + 'Full note. '.repeat(30).trim()
    const result = await send({
      featuredImageUrl: src,
      markdown:
        notes +
        '\n\n[![Diagram][diagram]](https://example.com/design)\n\nAfter the image.\n\n[diagram]: ' +
        src,
      linkedPosts: [{ boardSlug: 'ideas', postId: 'post_1', postTitle: 'New <dashboard>' }],
    })
    expect(result).toEqual({ state: 'succeeded', result: { externalId: '1.0' } })
    expect(postMessage).toHaveBeenCalledTimes(1)
    const msg = postMessage.mock.calls[0][0]
    expect(msg.channel).toBe('C1')
    expect(msg.thread_ts).toBeUndefined()
    expect(msg.blocks).toEqual([
      { type: 'divider' },
      expect.objectContaining({
        text: expect.objectContaining({ text: `📢 *<${release}|Launchpad v0.7.1>*` }),
      }),
      { type: 'context', elements: [{ type: 'plain_text', text: 'Released December 4, 2026' }] },
      { type: 'image', alt_text: 'Launchpad v0.7.1 featured image', slack_file: { id: 'F1' } },
      { type: 'markdown', text: notes },
      { type: 'image', alt_text: 'Diagram', slack_file: { id: 'F1' } },
      {
        type: 'markdown',
        text: '[Open image link](https://example.com/design)\n\nAfter the image.',
      },
      expect.objectContaining({ text: expect.objectContaining({ text: '*Linked feedback*' }) }),
      expect.objectContaining({
        text: expect.objectContaining({
          text: '• <https://feedback.example.com/b/ideas/posts/post_1|New &lt;dashboard&gt;>',
        }),
      }),
    ])
    expect(msg.text.split('\n').slice(0, 2)).toEqual([
      `📢 *<${release}|Launchpad v0.7.1>*`,
      'Released December 4, 2026',
    ])
    expect(JSON.stringify(msg)).not.toMatch(/secret|api\/storage|Old preview|test-token/)
    expect(read).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upload.mock.calls[0][0]).toEqual({
      file: expect.any(Buffer),
      filename: 'release-image.png',
      alt_txt: 'Launchpad v0.7.1 featured image',
    })
  })

  it('keeps the notes when an image cannot be uploaded and never reads private attachments or foreign storage paths', async () => {
    upload.mockRejectedValue(new Error('missing_scope'))
    await send({
      featuredImageUrl: '/api/storage/changelog/cover',
      markdown: [
        '![private](/api/storage/files/attachment?read=secret)',
        '![foreign](https://other.example.com/api/storage/changelog/forged)',
        '![stored](/api/storage/changelog/cover)',
        '`![literal](unchanged)` and <!channel>',
        '![external](https://cdn.example.com/release.png)',
      ].join('\n\n'),
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledTimes(1)
    const msg = postMessage.mock.calls[0][0]
    expect(msg.text).toContain(`<${release}|View featured image>`)
    for (const alt of ['private', 'foreign', 'stored'])
      expect(msg.text).toContain(`<${release}|View image in release notes: ${alt}>`)
    expect(msg.text).toContain('`![literal](unchanged)` and &lt;!channel>')
    expect(msg.blocks.at(-1)).toEqual({
      type: 'image',
      alt_text: 'external',
      image_url: 'https://cdn.example.com/release.png',
    })
    expect(JSON.stringify(msg)).not.toMatch(/secret|forged|missing_scope/)
  })

  it.each([
    { bytes: 'ffd8ffe000104a46', extension: 'jpeg' },
    { bytes: '4749463839611000', extension: 'gif' },
    { bytes: '3c73766720786d6c', extension: null },
  ])(
    'uses the image bytes to decide whether to upload ($extension)',
    async ({ bytes, extension }) => {
      read.mockResolvedValue({ body: Buffer.from(bytes, 'hex') })
      await send({ featuredImageUrl: '/api/storage/changelog/cover.png' })
      if (extension) {
        expect(upload).toHaveBeenCalledWith(
          expect.objectContaining({ filename: `release-image.${extension}` })
        )
      } else {
        expect(upload).not.toHaveBeenCalled()
        expect(postMessage.mock.calls[0][0].blocks.at(-1).text.text).toBe(
          `<${release}|View featured image>`
        )
      }
    }
  )

  it('preserves the full text across thread replies and observes Retry-After on a rejected reply', async () => {
    const markdown = 'a'.repeat(12000) + 'b'.repeat(12000) + 'Last paragraph.'
    postMessage
      .mockResolvedValueOnce({ ok: true, ts: 'root' })
      .mockRejectedValueOnce({ code: 'slack_webapi_rate_limited_error', retryAfter: 0 })
    expect(await send({ markdown })).toEqual({ state: 'succeeded', result: { externalId: 'root' } })
    const [root, limited, retried, last] = postMessage.mock.calls.map(([m]) => m)
    expect(root.thread_ts).toBeUndefined()
    expect(limited).toEqual(retried)
    expect(retried.thread_ts).toBe('root')
    expect(last.thread_ts).toBe('root')
    expect(retried.blocks).toEqual([{ type: 'markdown', text: 'b'.repeat(12000) }])
    expect(last.blocks).toEqual([{ type: 'markdown', text: 'Last paragraph.' }])
    expect(root.blocks.at(-1).text + retried.text + last.text).toBe(markdown)
  })

  it('keeps the release link when image extraction would exceed the Markdown budget', async () => {
    const { MAX_PARSED_MARKDOWN_LENGTH } = await import('@/lib/shared/markdown-length')
    await send({
      markdown:
        '![](https://help.example.com/api/storage/files/a?read=private-token)' +
        'a'.repeat(MAX_PARSED_MARKDOWN_LENGTH),
    })
    const blocks = postMessage.mock.calls[0][0].blocks
    expect(JSON.stringify(blocks)).toContain(release)
    expect(JSON.stringify(blocks)).not.toContain('private-token')
    expect(upload).not.toHaveBeenCalled()
  })

  it('threads overflow from feedback links at the Slack block limit', async () => {
    const linkedPosts = Array.from({ length: 56 }, (_, i) => ({
      postId: String(i),
      boardSlug: 'ideas',
      postTitle: `Idea ${i}`,
    }))
    await send({ linkedPosts })
    const [first, second] = postMessage.mock.calls.map(([m]) => m)
    expect(first.blocks).toHaveLength(50)
    expect(second.blocks).toHaveLength(10)
    expect(second.thread_ts).toBe('1.0')
    expect(second.text).toContain('Idea 55')
  })

  it.each([true, false])(
    'retries the same uploaded file before using its fallback (becomes ready: %s)',
    async (ready) => {
      const rejected = {
        code: 'slack_webapi_platform_error',
        data: {
          error: 'invalid_blocks',
          response_metadata: {
            messages: [
              '[ERROR] invalid slack file [json-pointer:/blocks/3/slack_file.id/slack_file]',
            ],
          },
        },
      }
      let attempts = 0
      postMessage.mockImplementation(async ({ blocks }) => {
        if (blocks[3].slack_file && (++attempts <= 2 || !ready)) throw rejected
        return { ok: true, ts: '1.0' }
      })
      vi.useFakeTimers()
      try {
        const result = send({
          featuredImageUrl: '/api/storage/changelog/cover',
          markdown: 'Notes.',
        })
        await vi.waitFor(() => expect(postMessage).toHaveBeenCalled())
        await vi.runAllTimersAsync()
        expect(await result).toEqual({ state: 'succeeded', result: { externalId: '1.0' } })
        const messages = postMessage.mock.calls.map(([m]) => m)
        expect(attempts).toBeGreaterThanOrEqual(3)
        expect(messages.slice(0, attempts)).toEqual(Array(attempts).fill(messages[0]))
        expect(upload).toHaveBeenCalledTimes(1)
        const last = messages.at(-1)
        expect(last.text).toContain('Notes.')
        if (ready) expect(last.blocks[3].slack_file).toEqual({ id: 'F1' })
        else expect(last.blocks[3].text.text).toBe(`<${release}|View featured image>`)
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('replaces a rejected external image without removing the featured image or notes', async () => {
    postMessage.mockRejectedValueOnce({
      code: 'slack_webapi_platform_error',
      data: {
        error: 'invalid_blocks',
        response_metadata: { messages: ['invalid image [json-pointer:/blocks/5/image_url]'] },
      },
    })
    await send({
      featuredImageUrl: '/api/storage/changelog/cover',
      markdown: 'Before.\n\n![Picture](https://cdn.example.com/photo)\n\nAfter.',
    })
    expect(postMessage).toHaveBeenCalledTimes(2)
    const [original, retry] = postMessage.mock.calls.map(([m]) => m)
    expect(original.blocks[3]).toMatchObject({ type: 'image', slack_file: { id: 'F1' } })
    expect(retry.blocks[3]).toEqual(original.blocks[3])
    expect(original.blocks[5].type).toBe('image')
    expect(retry.blocks[5].text.text).toContain(`<${release}|View image in release notes: Picture>`)
    expect(retry.text).toContain('After.')
  })

  it('does not replay a partial thread after an ambiguous transport failure', async () => {
    postMessage
      .mockResolvedValueOnce({ ok: true, ts: 'root' })
      .mockRejectedValueOnce(new Error('connection lost'))
    expect(await send({ markdown: 'a'.repeat(12001) })).toMatchObject({ state: 'uncertain' })
    expect(postMessage).toHaveBeenCalledTimes(2)
  })
})
