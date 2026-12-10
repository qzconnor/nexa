import { openAppWindows } from '../window/main-window'

/** Chromium's Battery Status API, which main has no counterpart of. */
const SCRIPT = 'navigator.getBattery ? navigator.getBattery().then((b) => ({ level: b.level, charging: b.charging })) : null'
const TIMEOUT_MS = 2_000

/**
 * The battery as a window of the app reads it: main has no API for it, and every platform's own way
 * (WMI, sysfs, `pmset`) would take a process of its own on each look. The main window lives on hidden
 * in the tray, so there is one nearly always; without one, null.
 */
export async function readBattery(): Promise<{ level: number; charging: boolean } | null> {
  const win = openAppWindows()[0]
  if (!win) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), TIMEOUT_MS)))
  try {
    const value: unknown = await Promise.race([win.webContents.executeJavaScript(SCRIPT, false), late])
    if (typeof value !== 'object' || value === null) return null
    const { level, charging } = value as Record<string, unknown>
    return typeof level === 'number' && level >= 0 && level <= 1 ? { level, charging: charging === true } : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
