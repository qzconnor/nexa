import { open } from 'node:fs/promises'

/** Read at once: parsing this much takes a millisecond or two, then the event loop has its turn. */
const CHUNK_BYTES = 256 * 1024
const NEWLINE = 0x0a

/**
 * Every line of a JSON-lines file (`.jsonl`) that parses, in order; lines that don't (cut off by a
 * crash or while they were written) are left out. Read piece by piece: a chat's transcript runs to
 * tens of megabytes, and as one string, split and parsed at once, it held up the main process (and with
 * it every window's input) and took several times its size in memory. `skip`: lines that begin like
 * this aren't even decoded. The number of lines that aren't empty or skipped. Throws when the file
 * can't be read.
 */
export async function eachJsonLine(file: string, onValue: (value: unknown) => void, skip: readonly string[] = [], chunkBytes = CHUNK_BYTES): Promise<number> {
  const skipped = skip.map((prefix) => Buffer.from(prefix))
  let lines = 0
  const take = (bytes: Buffer, start: number, end: number) => {
    if (end <= start || skipped.some((prefix) => end - start >= prefix.length && bytes.compare(prefix, 0, prefix.length, start, start + prefix.length) === 0)) return
    const line = bytes.toString('utf8', start, end)
    if (!line.trim()) return
    lines++
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      return
    }
    onValue(value)
  }
  const handle = await open(file, 'r')
  try {
    const chunk = Buffer.allocUnsafe(chunkBytes)
    // The beginning of a line whose end comes with a later piece.
    let rest: Buffer[] = []
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
      if (!bytesRead) break
      const bytes = chunk.subarray(0, bytesRead)
      let start = 0
      for (let end = bytes.indexOf(NEWLINE); end >= 0; end = bytes.indexOf(NEWLINE, start)) {
        if (rest.length) {
          const line = Buffer.concat([...rest, bytes.subarray(start, end)])
          rest = []
          take(line, 0, line.length)
        } else take(bytes, start, end)
        start = end + 1
      }
      // Copied: the next read goes into the same memory.
      if (start < bytes.length) rest.push(Buffer.from(bytes.subarray(start)))
    }
    if (rest.length) {
      const line = Buffer.concat(rest)
      take(line, 0, line.length)
    }
  } finally {
    await handle.close()
  }
  return lines
}
