import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

/** Screenshots the human pasted into a coordinator live in Claude Code's per-session temp folder
 *  (the coordinator sees `[Image: source: <path>]`), which goes away with the session, and a
 *  worker never sees them. spawn_agent copies the ones the coordinator passes into the mission's
 *  own folder under <repo>/.orc/ (excluded from git), so workers and the Verifier can Read them. */

const ImageExt = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const MaxImages = 10
const MaxBytes = 20 * 1024 * 1024

export function missionImagesDir(repo: string, mission: string): string {
  return join(repo, '.orc', 'images', mission)
}

/** The images the human pasted into a Claude Code session, by paste number (`[Image #N]`), read from
 *  its transcript: a user entry lists `imagePasteIds` and carries one base64 image block per id. */
export function transcriptImages(transcriptPath: string): Map<number, { data: Buffer; ext: string }> {
  const out = new Map<number, { data: Buffer; ext: string }>()
  let text = ''
  try {
    text = readFileSync(transcriptPath, 'utf8')
  } catch {
    return out
  }
  for (const line of text.split('\n')) {
    if (!line.includes('"imagePasteIds"')) continue
    try {
      const e = JSON.parse(line) as { imagePasteIds?: number[]; message?: { content?: unknown } }
      const blocks = Array.isArray(e.message?.content) ? (e.message!.content as { type?: string; source?: { type?: string; media_type?: string; data?: string } }[]) : []
      const imgs = blocks.filter((b) => b.type === 'image' && b.source?.type === 'base64' && b.source.data)
      ;(e.imagePasteIds ?? []).forEach((id, i) => {
        const b = imgs[i]
        if (!b) return
        const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' }[b.source!.media_type ?? ''] ?? '.png'
        out.set(id, { data: Buffer.from(b.source!.data!, 'base64'), ext })
      })
    } catch {
      // a partial last line while the session writes: skip it
    }
  }
  return out
}

/** A paste number from "3", "#3", "Image #3" or "[Image #3]", or from Claude Code's temp path
 *  ".../<sessionId>/images/3.png" when it is the caller's own session: a path from another session
 *  (relayed by the main session, say) must not turn into the caller's paste #3. */
function pasteNumber(ref: string, sessionId: string | null): number | null {
  const n = /^\[?(?:image\s*)?#?(\d+)\]?$/i.exec(ref.trim())
  if (n) return Number(n[1])
  const p = /[\\/]([^\\/]+)[\\/]images[\\/](\d+)\.\w+$/.exec(ref.trim())
  return p && sessionId && p[1] === sessionId ? Number(p[2]) : null
}

async function saveBytes(dir: string, data: Buffer, ext: string): Promise<string> {
  await mkdir(dir, { recursive: true })
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 16)
  const target = join(dir, `${hash}${ext === '.jpeg' ? '.jpg' : ext}`)
  if (!existsSync(target)) await writeFile(target, data)
  return target
}

/** Copies each image into the mission's folder (named by content hash, so the same screenshot
 *  passed twice is one file). A ref is a file path or a paste number ("#1", "Image #1"); a paste
 *  number, or a path that no longer exists, is read from `transcriptPath` (the session it was
 *  pasted into). Returns the copies' paths and one line per ref it skipped. */
export async function copyMissionImages(dir: string, refs: string[], transcriptPath?: string | null): Promise<{ copied: string[]; skipped: string[] }> {
  const copied: string[] = []
  const skipped: string[] = []
  let pasted: Map<number, { data: Buffer; ext: string }> | null = null
  for (const ref of [...new Set(refs.map((x) => x.trim()).filter(Boolean))]) {
    if (copied.length >= MaxImages) {
      skipped.push(`${ref} (more than ${MaxImages} images)`)
      continue
    }
    const st = await stat(ref).catch(() => null)
    if (st?.isFile()) {
      const ext = extname(ref).toLowerCase()
      if (!ImageExt.has(ext)) skipped.push(`${ref} (not a png, jpg, gif or webp image)`)
      else if (st.size > MaxBytes) skipped.push(`${ref} (larger than 20 MB)`)
      else copied.push(await saveBytes(dir, await readFile(ref), ext))
      continue
    }
    const n = pasteNumber(ref, transcriptPath ? basename(transcriptPath).replace(/\.jsonl$/, '') : null)
    if (n !== null && transcriptPath) {
      pasted ??= transcriptImages(transcriptPath)
      const img = pasted.get(n)
      if (img) {
        copied.push(await saveBytes(dir, img.data, img.ext))
        continue
      }
    }
    skipped.push(`${ref} (${n !== null ? `no pasted image #${n} in your session` : 'no such file'})`)
  }
  // "#1" and its temp path can name the same screenshot: one copy, listed once.
  return { copied: [...new Set(copied)], skipped }
}

/** Every image in the mission's folder (for the Verifier). */
export function listMissionImages(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((f) => ImageExt.has(extname(f).toLowerCase()))
      .sort()
      .map((f) => join(dir, f))
  } catch {
    return []
  }
}

/** The lines appended to a worker's task when it gets screenshots. */
export function imagesNote(copied: string[]): string {
  return copied.length
    ? `\n\nScreenshots from the human (Read each one before you start; they show what the task is about):\n${copied.map((p) => `- ${p}`).join('\n')}`
    : ''
}
