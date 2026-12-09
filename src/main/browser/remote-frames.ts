import type { NativeImage } from 'electron'
import type { BrowserFrame, BrowserFrameUpdate } from '@shared/browser'

/** At most one picture a second per device and tab: they go through the server, maybe to a phone on mobile data. */
const MIN_INTERVAL_MS = 1000
/** How long an ask waits for a new picture before it gets none; the asking device gives a request 30 s. */
const HOLD_MS = 20_000
/** A page stays watched this long after an answer, for the device's next ask. */
const LINGER_MS = 10_000
/** Tabs one device gets pictures of at a time. */
const MAX_PER_DEVICE = 4
/**
 * An ask that got no picture of the page for this long makes it draw (`refresh`), and again each time:
 * a page in a covered or minimized window draws nothing by itself, the user being at the other device.
 */
const REFRESH_MS = 1000

export interface RemoteFramesDeps<I> {
  /** Starts or stops main's own watch of a tab's page (`BrowserFrames.watch` with a listener). */
  watch(tabId: string, listener: (image: I) => void, on: boolean): void
  /** Makes the page draw once; its picture comes to the listeners (`BrowserFrames.refresh`). */
  refresh(tabId: string): Promise<void>
  /** Whether other devices may see the tab's page now: an agent drives it, and the user hasn't taken it over. */
  shareable(tabId: string): boolean
  /** The picture as it goes to the device, small enough to pass the server; null: none goes. */
  encode(image: I): BrowserFrame | null
  /** `end` runs once the device stops watching this one (`remoteSender`). */
  onDeviceEnd(device: string, end: () => void): void
  log?: (message: string) => void
}

interface Ask {
  after: number | null
  resolve: (update: BrowserFrameUpdate | null) => void
  hold: ReturnType<typeof setTimeout>
  /** Waits for the interval since the last picture. */
  wait: ReturnType<typeof setTimeout> | null
  /** Waits to make the page draw. */
  kick: ReturnType<typeof setTimeout> | null
}

interface Source<I> {
  device: string
  tab: string
  listener: (image: I) => void
  /** The newest picture of the page, its number and when it came. */
  image: I | null
  seq: number
  imageAt: number
  sentAt: number
  /** The picture sent last, by number and as it went: the same again doesn't go to a device that has it. */
  sentSeq: number | null
  sentUrl: string | null
  ask: Ask | null
  linger: ReturnType<typeof setTimeout> | null
  /** Told the log that the page gave no picture. */
  reported: boolean
}

/**
 * Pictures of browser pages for other devices (Remote Control), which see what an agent does in a
 * chat's browser here. They ask for one picture at a time (`next`) and for the next once they have it,
 * so a picture goes only when the one before has arrived: a slow connection (a phone on mobile data)
 * gets fewer, and never a queue of them that would hold up the chat's events behind it at the server.
 * Only pages an agent drives, and none while the user has the page to themselves (a login): what they
 * type there stays theirs, as it does for the agent.
 */
export class RemoteFrames<I> {
  private readonly sources = new Map<string, Source<I>>()
  private readonly devices = new Set<string>()
  /** Numbers of pictures; from the clock, so the numbers of a run go on past those of the last one. */
  private seq = Date.now()

  constructor(private readonly deps: RemoteFramesDeps<I>) {}

  /** The next picture of the tab's page newer than `after`; null when none came for a while, or the device asked anew. */
  next(device: string, tab: string, after: number | null): Promise<BrowserFrameUpdate | null> {
    const source = this.source(device, tab)
    // An older ask of the device for the tab gives way.
    this.reply(source, null)
    if (source.linger) clearTimeout(source.linger)
    source.linger = null
    return new Promise((resolve) => {
      const ask: Ask = { after, resolve, hold: setTimeout(() => this.timeOut(source), HOLD_MS), wait: null, kick: null }
      source.ask = ask
      this.kickLater(source, ask)
      this.offer(source)
    })
  }

  /** While the ask waits and the page sends no picture by itself, it is made to draw now and then. */
  private kickLater(source: Source<I>, ask: Ask): void {
    ask.kick = setTimeout(() => {
      ask.kick = null
      if (source.ask !== ask) return
      const quiet = Date.now() - source.imageAt >= REFRESH_MS
      const drawn = quiet && this.deps.shareable(source.tab) ? this.deps.refresh(source.tab).catch(() => undefined) : Promise.resolve()
      void drawn.then(() => {
        if (source.ask === ask) this.kickLater(source, ask)
      })
    }, REFRESH_MS)
  }

  private timeOut(source: Source<I>): void {
    if (source.image === null && !source.reported && this.deps.shareable(source.tab)) {
      source.reported = true
      this.deps.log?.(`no picture of browser tab ${source.tab} for ${source.device}: the page drew nothing and could not be captured`)
    }
    this.reply(source, null)
  }

  /** The device stopped watching this one: its pictures end, an ask still waiting gets none. */
  endDevice(device: string): void {
    this.devices.delete(device)
    for (const source of [...this.sources.values()]) if (source.device === device) this.end(source)
  }

  dispose(): void {
    for (const source of [...this.sources.values()]) this.end(source)
    this.devices.clear()
  }

  private source(device: string, tab: string): Source<I> {
    const key = `${device}\n${tab}`
    let source = this.sources.get(key)
    if (source) return source
    const own = [...this.sources.values()].filter((s) => s.device === device)
    // The one it asked of longest ago makes room.
    if (own.length >= MAX_PER_DEVICE) this.end(own[0]!)
    source = {
      device,
      tab,
      listener: () => undefined,
      image: null,
      seq: 0,
      imageAt: 0,
      sentAt: 0,
      sentSeq: null,
      sentUrl: null,
      ask: null,
      linger: null,
      reported: false,
    }
    const self = source
    source.listener = (image) => this.onImage(self, image)
    this.sources.set(key, source)
    if (!this.devices.has(device)) {
      this.devices.add(device)
      this.deps.onDeviceEnd(device, () => this.endDevice(device))
    }
    this.deps.watch(tab, source.listener, true)
    return source
  }

  private onImage(source: Source<I>, image: I): void {
    // While the user has the page, nothing of it goes out: not even the newest picture from before.
    if (!this.deps.shareable(source.tab)) return
    source.image = image
    source.seq = ++this.seq
    source.imageAt = Date.now()
    this.offer(source)
  }

  /** Answers the waiting ask with the newest picture, once there is one it hasn't got and the interval allows. */
  private offer(source: Source<I>): void {
    const ask = source.ask
    if (!ask || ask.wait || source.image === null || source.seq === ask.after || !this.deps.shareable(source.tab)) return
    const wait = source.sentAt + MIN_INTERVAL_MS - Date.now()
    if (wait > 0) {
      ask.wait = setTimeout(() => {
        ask.wait = null
        this.offer(source)
      }, wait)
      return
    }
    let frame: BrowserFrame | null = null
    try {
      frame = this.deps.encode(source.image)
    } catch {
      // A picture that can't be made: the next one may.
    }
    if (!frame) return
    // The page made to draw looks as before: the device that has that picture waits for a change.
    if (ask.after !== null && ask.after === source.sentSeq && frame.url === source.sentUrl) return
    source.sentAt = Date.now()
    source.sentSeq = source.seq
    source.sentUrl = frame.url
    this.reply(source, { seq: source.seq, frame })
  }

  private reply(source: Source<I>, update: BrowserFrameUpdate | null): void {
    const ask = source.ask
    if (!ask) return
    clearTimeout(ask.hold)
    if (ask.wait) clearTimeout(ask.wait)
    if (ask.kick) clearTimeout(ask.kick)
    source.ask = null
    ask.resolve(update)
    if (this.sources.get(`${source.device}\n${source.tab}`) !== source) return
    if (source.linger) clearTimeout(source.linger)
    source.linger = setTimeout(() => this.end(source), LINGER_MS)
  }

  private end(source: Source<I>): void {
    const key = `${source.device}\n${source.tab}`
    if (this.sources.get(key) !== source) return
    this.sources.delete(key)
    if (source.linger) clearTimeout(source.linger)
    source.linger = null
    // Gone from the list first, so the answer starts no new lingering.
    this.reply(source, null)
    this.deps.watch(source.tab, source.listener, false)
  }
}

/** A picture for another device fits in this box (device pixels): a desktop's page 1024 wide, a phone's 1024 high. */
const BOX = 1024
const JPEG_QUALITY = 60
/** One message through the server carries 1 MB at most, as base64 and sealed; a larger picture is made again smaller and coarser. */
const MAX_JPEG_BYTES = 400 * 1024

/** A painted frame of a page as it goes to another device; null when it is empty or too large even made coarse. */
export function remoteFrame(image: NativeImage): BrowserFrame | null {
  const { width, height } = image.getSize()
  if (!width || !height || image.isEmpty()) return null
  const scale = Math.min(1, BOX / Math.max(width, height))
  const fit = (s: number) => (s < 1 ? image.resize({ width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)), quality: 'good' }) : image)
  let jpeg = fit(scale).toJPEG(JPEG_QUALITY)
  if (jpeg.length > MAX_JPEG_BYTES) jpeg = fit(scale * 0.7).toJPEG(45)
  if (jpeg.length > MAX_JPEG_BYTES) return null
  return { url: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width, height }
}
