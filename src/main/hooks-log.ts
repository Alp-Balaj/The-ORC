import { appendFileSync, renameSync, statSync } from 'node:fs'

/** hooks.jsonl keeps every raw hook payload so status bugs can be diagnosed from a file. It used
 *  to grow forever (226 MB in two weeks). Past MaxBytes it is moved to `<file>.1` (replacing the
 *  previous one), so at most about 2 × MaxBytes stay on disk. Size is checked on the first append
 *  and then every CheckEvery appends, so the hot path stays one append. */
export class HooksLog {
  private appends = 0
  private failed = false
  private readonly file: string
  private readonly maxBytes: number
  private readonly checkEvery: number

  constructor(file: string, maxBytes = 50 * 1024 * 1024, checkEvery = 500) {
    this.file = file
    this.maxBytes = maxBytes
    this.checkEvery = checkEvery
  }

  append(entry: unknown): void {
    try {
      if (this.appends++ % this.checkEvery === 0) this.rotateIfLarge()
      appendFileSync(this.file, JSON.stringify(entry) + '\n')
    } catch (err) {
      // Log once: a persistent failure (disk full) must not spam on every hook event.
      if (!this.failed) {
        this.failed = true
        console.error('could not append to', this.file, err)
      }
    }
  }

  private rotateIfLarge(): void {
    const size = statSync(this.file, { throwIfNoEntry: false })?.size ?? 0
    if (size > this.maxBytes) renameSync(this.file, `${this.file}.1`)
  }
}
