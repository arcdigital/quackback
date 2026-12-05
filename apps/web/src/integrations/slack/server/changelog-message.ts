import type { WebClient } from '@slack/web-api'
import type { RootContent } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import { markdownFitsParser } from '@/lib/server/markdown-budget'
import { MAX_PARSED_MARKDOWN_LENGTH } from '@/lib/shared/markdown-length'
import { sanitizeUrl } from '@/lib/shared/utils/sanitize'
import { sectionUrl, type SectionOrigins } from '@/lib/shared/section-links'
import { buildPostUrl } from '@/lib/server/integrations/message-utils'
import { storedAssetKeyFromSrc } from '@/lib/server/storage/asset-url'
import { getS3Object, isPublicStorageKey, MAX_FILE_SIZE } from '@/lib/server/storage/s3'
import { isTrustedInlineMediaUrl } from '@/lib/server/storage/trusted-url'
import { readBodyWithLimit } from '@/lib/server/utils/read-body'
import { sniffImageMime } from '@/lib/server/content/magic-bytes'
import { logger } from '@/lib/server/logger'
import { escapeSlackMrkdwn } from './message'

export interface SlackChangelogDetails {
  markdown: string
  featuredImageUrl: string | null
  date: string
  linkedPosts: { postId: string; postTitle: string; boardSlug: string }[]
}

type NotePart = string | { src: string; alt: string }
type Block =
  | { type: 'divider' }
  | { type: 'context'; elements: { type: 'plain_text'; text: string }[] }
  | { type: 'markdown'; text: string }
  | { type: 'section'; text: { type: 'mrkdwn'; text: string; verbatim: true } }
  | { type: 'image'; alt_text: string; slack_file: { id: string } }
  | { type: 'image'; alt_text: string; image_url: string }
type ImageBlock = Extract<Block, { type: 'image' }>

const markdownParser = unified().use(remarkParse)
const log = logger.child({ component: 'slack-changelog' })
const MARKDOWN_LIMIT = 12_000
const BLOCK_LIMIT = 50
const releaseDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

function section(text: string): Block {
  return { type: 'section', text: { type: 'mrkdwn', text, verbatim: true } }
}

function link(url: string, label: string) {
  return `<${url}|${escapeSlackMrkdwn(label).replaceAll('|', '｜')}>`
}

/** Lift Markdown images in reading order. Code examples keep their literal image syntax. */
function noteParts(markdown: string, releaseUrl: string): NotePart[] {
  if (!markdown.includes('[')) return [markdown]
  // The header links to the full entry. Raw Markdown can contain private storage links.
  if (markdown.length > MAX_PARSED_MARKDOWN_LENGTH || !markdownFitsParser(markdown)) return []
  const tree = markdownParser.parse(markdown)
  const definitions = new Map<string, string>()
  const hasImage = new Set<RootContent>()
  function index(node: RootContent): boolean {
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node.url)
    if ('children' in node) {
      for (const child of node.children) if (index(child)) hasImage.add(node)
    }
    return node.type === 'image' || node.type === 'imageReference' || hasImage.has(node)
  }
  tree.children.forEach(index)
  const parts: NotePart[] = []
  let text = ''
  let offset = 0
  function replace(start: number, end: number, value = '') {
    text += markdown.slice(offset, start) + value
    offset = end
  }
  function walk(node: RootContent) {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return
    if (node.type === 'definition') {
      replace(start, end)
    } else if (node.type === 'image' || node.type === 'imageReference') {
      const src = node.type === 'image' ? node.url : definitions.get(node.identifier)
      if (!src) return
      replace(start, end)
      parts.push(text, { src, alt: node.alt || 'Release image' })
      text = ''
    } else if (node.type === 'linkReference' || (node.type === 'link' && hasImage.has(node))) {
      // Inline reference links so they also work across thread replies. A linked image
      // gets a separate clickable caption, since Slack image blocks have no link target.
      const target = node.type === 'link' ? node.url : definitions.get(node.identifier)
      const url = target && sanitizeUrl(target)
      const href = url && (storedAssetKeyFromSrc(url) ? releaseUrl : new URL(url, releaseUrl).href)
      const destination = href?.replaceAll('(', '%28').replaceAll(')', '%29')
      const imageLink = hasImage.has(node)
      replace(
        start,
        node.children[0]?.position?.start.offset ?? end,
        destination && !imageLink ? '[' : ''
      )
      node.children.forEach(walk)
      replace(
        node.children.at(-1)?.position?.end.offset ?? end,
        end,
        destination
          ? imageLink
            ? `\n\n[Open image link](${destination})${markdown[end] === '\n' ? '' : '\n\n'}`
            : `](${destination})`
          : ''
      )
    } else if ('children' in node) node.children.forEach(walk)
  }
  tree.children.forEach(walk)
  parts.push(text + markdown.slice(offset))
  return parts
}

async function uploadImage(
  client: WebClient,
  key: string,
  alt: string
): Promise<string | undefined> {
  const object = await getS3Object(key, `bytes=0-${MAX_FILE_SIZE}`)
  const bytes = await readBodyWithLimit(new Response(object.body), MAX_FILE_SIZE)
  if (!bytes) return
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const mime = sniffImageMime(file)
  if (!mime || !['image/png', 'image/jpeg', 'image/gif'].includes(mime)) return
  // Complete privately: the image block shares the file in the announcement itself.
  const uploaded = await client.filesUploadV2({
    file,
    filename: `release-image.${mime.slice(6)}`,
    alt_txt: alt,
  })
  return uploaded.files[0]?.files?.[0]?.id
}

export async function changelogPages(
  client: WebClient,
  entry: { id: string; title: string },
  details: SlackChangelogDetails,
  links: SectionOrigins
) {
  const url = sectionUrl('changelog', `/changelog/${entry.id}`, links)
  function imageLink(inlineAlt?: string) {
    const label =
      inlineAlt === undefined
        ? 'View featured image'
        : `View image in release notes: ${inlineAlt.slice(0, 350)}`
    return section(link(url, label))
  }
  const date = releaseDate.format(new Date(details.date))
  const pages: Block[][] = [[]]
  let page = pages[0]!
  let markdownLength = 0
  function add(block: Block) {
    const length = block.type === 'markdown' ? block.text.length : 0
    if (page.length >= BLOCK_LIMIT || markdownLength + length > MARKDOWN_LIMIT) {
      page = []
      pages.push(page)
      markdownLength = 0
    }
    page.push(block)
    markdownLength += length
  }
  function addMarkdown(text: string) {
    let rest = text.trim().replace(/<(?=[!@#])/g, '&lt;')
    while (rest.length > MARKDOWN_LIMIT) {
      const window = rest.slice(0, MARKDOWN_LIMIT)
      let end = window.lastIndexOf('\n') + 1 || window.lastIndexOf(' ') + 1 || MARKDOWN_LIMIT
      if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end--
      add({ type: 'markdown', text: rest.slice(0, end) })
      rest = rest.slice(end)
    }
    if (rest) add({ type: 'markdown', text: rest })
  }

  const uploaded = new Map<string, string | undefined>()
  async function imageBlock({
    src,
    alt,
  }: {
    src: string
    alt: string
  }): Promise<ImageBlock | undefined> {
    const altText = alt.slice(0, 2000)
    const key = storedAssetKeyFromSrc(src)
    if (key && isPublicStorageKey(key) && isTrustedInlineMediaUrl(src)) {
      if (!uploaded.has(key)) {
        let id: string | undefined
        try {
          id = await uploadImage(client, key, altText)
        } catch {
          log.warn({ changelog_id: entry.id }, 'could not upload changelog image to Slack')
        }
        uploaded.set(key, id)
      }
      const id = uploaded.get(key)
      if (id) return { type: 'image', alt_text: altText, slack_file: { id } }
    } else if (!key && URL.canParse(src)) {
      const remote = new URL(src)
      if (
        remote.protocol === 'https:' &&
        !remote.username &&
        !remote.password &&
        remote.href.length <= 3000
      ) {
        return { type: 'image', alt_text: altText, image_url: remote.href }
      }
    }
  }

  add({ type: 'divider' })
  add(section(`📢 *${link(url, entry.title)}*`))
  add({ type: 'context', elements: [{ type: 'plain_text', text: `Released ${date}` }] })
  let featuredImage: ImageBlock | undefined
  if (details.featuredImageUrl) {
    featuredImage = await imageBlock({
      src: details.featuredImageUrl,
      alt: `${entry.title} featured image`,
    })
    add(featuredImage ?? imageLink())
  }
  for (const part of noteParts(details.markdown, url)) {
    if (typeof part === 'string') addMarkdown(part)
    else add((await imageBlock(part)) ?? imageLink(part.alt))
  }
  if (details.linkedPosts.length) {
    add(section('*Linked feedback*'))
    for (const post of details.linkedPosts)
      add(section(`• ${link(buildPostUrl(links, post.boardSlug, post.postId), post.postTitle)}`))
  }
  return {
    pages,
    imageFallback: (block: ImageBlock) =>
      imageLink(block === featuredImage ? undefined : block.alt_text),
  }
}
