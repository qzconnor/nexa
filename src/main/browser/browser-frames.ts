import type { NativeImage, WebContents } from 'electron'
import type { BrowserFrame } from '@shared/browser'
import { BrowserEvent } from '@shared/browser-ipc'
import { withTimeout } from './page-driver'

/** At most this many pictures a second per page; the chat's preview needs no more. */
const FRAME_INTERVAL_MS = 300
/** Wide enough for the preview in the chat on a sharp screen, small enough to send a few a second. */
const FRAME_WIDTH = 1280
const JPEG_QUALITY = 72
/** How often a watched tab without a page (asleep, not attached yet) is looked at again. */
const RETRY_MS = 1000

/** Main itself watching a page (Remote Control): it gets each picture as it is, at the same pace as the windows. */
export type FrameListener = (image: NativeImage) => void

/** Who watches a page: a window (gets small JPEGs), or main itself. */
type FrameHost = WebContents | FrameListener

interface Watch {
  /** The windows (and listeners of main) that watch, with how many of their parts do. */
  hosts: Map<FrameHost, number>
  contents: WebContents | null
  latest: NativeImage | null
  sentAt: number
  timer: NodeJS.Timeout | null
  retry: NodeJS.Timeout | null
  /** A `refresh` runs. */
  refreshing: boolean
}

/** A capture that takes longer has hung (a page that can't draw). */
const CAPTURE_TIMEOUT_MS = 3000

/**
 * Live pictures of browser pages for the chat's browser cards, which only look on (the page itself
 * stays in its `<webview>`). While a window watches a tab, each painted frame of its page goes there
 * as a small JPEG, a few a second at most. A page that isn't drawn (no panel shows it and no agent
 * drives it) paints nothing: the window keeps the last picture. Main watches the same way for other
 * devices (`RemoteFrames`).
 */
export class BrowserFrames {
  private readonly watches = new Map<string, Watch>()

  constructor(private readonly contentsOf: (browserId: string) => WebContents | null) {}

  /** A part of the window (or main) starts or stops watching a tab; counted, as several cards may show one. */
  watch(browserId: string, host: FrameHost, on: boolean): void {
    let watch = this.watches.get(browserId)
    if (on) {
      if (!watch) {
        watch = { hosts: new Map(), contents: null, latest: null, sentAt: 0, timer: null, retry: null, refreshing: false }
        this.watches.set(browserId, watch)
      }
      const known = watch.hosts.has(host)
      watch.hosts.set(host, (watch.hosts.get(host) ?? 0) + 1)
      if (!known && typeof host !== 'function') host.once('destroyed', () => this.dropHost(browserId, host))
      this.subscribe(browserId, watch)
      return
    }
    if (!watch) return
    const count = (watch.hosts.get(host) ?? 0) - 1
    if (count > 0) watch.hosts.set(host, count)
    else watch.hosts.delete(host)
    if (!watch.hosts.size) this.end(browserId, watch)
  }

  dispose(): void {
    for (const [id, watch] of this.watches) this.end(id, watch)
  }

  /**
   * Makes a watched page draw once and passes the picture on, for a page that draws nothing by itself:
   * its window is covered or minimized (the user is at another device). A page that was never on screen
   * can't even be captured alone then (`UnknownVizError`, then captures that never end) until its
   * window draws: a capture of the window, kept hidden, makes it draw, the page in it too. Hidden, so
   * the window's own page stays hidden (it would mark chats as read). Tried in Electron 45 on Windows.
   */
  async refresh(browserId: string): Promise<void> {
    const watch = this.watches.get(browserId)
    const contents = watch?.contents
    if (!watch || !contents || contents.isDestroyed() || watch.refreshing) return
    watch.refreshing = true
    try {
      const window = contents.hostWebContents
      if (window && !window.isDestroyed()) await withTimeout(window.capturePage(undefined, { stayHidden: true }), CAPTURE_TIMEOUT_MS, 'window not captured')
      const image = await withTimeout(contents.capturePage(), CAPTURE_TIMEOUT_MS, 'page not captured')
      if (watch.contents === contents && this.watches.get(browserId) === watch && !image.isEmpty()) this.onFrame(browserId, watch, image)
    } catch {
      // It may work the next time (a covered window takes a few).
    } finally {
      watch.refreshing = false
    }
  }

  private dropHost(browserId: string, host: WebContents): void {
    const watch = this.watches.get(browserId)
    if (!watch) return
    watch.hosts.delete(host)
    if (!watch.hosts.size) this.end(browserId, watch)
  }

  /** Follows the tab's page, also when it comes later or anew (a tab wakes, the window reloads). */
  private subscribe(browserId: string, watch: Watch): void {
    const contents = this.contentsOf(browserId)
    if (contents && contents !== watch.contents) {
      this.unsubscribe(watch)
      watch.contents = contents
      try {
        contents.beginFrameSubscription(false, (image) => this.onFrame(browserId, watch, image))
      } catch {
        watch.contents = null
      }
      contents.once('destroyed', () => {
        if (watch.contents === contents) watch.contents = null
      })
      // The page as it is now, before it paints again (if it is drawn at all).
      void contents
        .capturePage()
        .then((image) => {
          if (watch.contents === contents && !image.isEmpty()) this.onFrame(browserId, watch, image)
        })
        .catch(() => undefined)
    }
    if (!watch.retry) {
      watch.retry = setInterval(() => {
        if (!watch.contents || watch.contents.isDestroyed() || watch.contents !== this.contentsOf(browserId)) this.subscribe(browserId, watch)
      }, RETRY_MS)
    }
  }

  private unsubscribe(watch: Watch): void {
    const contents = watch.contents
    watch.contents = null
    if (!contents || contents.isDestroyed()) return
    try {
      contents.endFrameSubscription()
    } catch {
      // Gone meanwhile.
    }
  }

  private end(browserId: string, watch: Watch): void {
    this.unsubscribe(watch)
    if (watch.timer) clearTimeout(watch.timer)
    if (watch.retry) clearInterval(watch.retry)
    this.watches.delete(browserId)
  }

  /** The newest frame goes out at once, or when the interval allows; frames in between are dropped. */
  private onFrame(browserId: string, watch: Watch, image: NativeImage): void {
    watch.latest = image
    if (watch.timer) return
    const wait = Math.max(0, watch.sentAt + FRAME_INTERVAL_MS - Date.now())
    watch.timer = setTimeout(() => {
      watch.timer = null
      const latest = watch.latest
      watch.latest = null
      if (!latest || !this.watches.has(browserId)) return
      watch.sentAt = Date.now()
      this.send(browserId, watch, latest)
    }, wait)
  }

  private send(browserId: string, watch: Watch, image: NativeImage): void {
    const size = image.getSize()
    if (!size.width || !size.height) return
    // Made once for all windows, and only when one watches: main's listeners make their own.
    let frame: BrowserFrame | null = null
    for (const host of [...watch.hosts.keys()]) {
      if (typeof host === 'function') {
        try {
          host(image)
        } catch (error) {
          console.warn('[browser] frame listener failed', error)
        }
        continue
      }
      if (host.isDestroyed()) continue
      if (!frame) {
        const scaled = size.width > FRAME_WIDTH ? image.resize({ width: FRAME_WIDTH, quality: 'good' }) : image
        frame = { url: `data:image/jpeg;base64,${scaled.toJPEG(JPEG_QUALITY).toString('base64')}`, width: size.width, height: size.height }
      }
      host.send(BrowserEvent.frame, browserId, frame)
    }
  }
}
