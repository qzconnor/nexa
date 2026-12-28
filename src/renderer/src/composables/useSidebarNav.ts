import { CalendarClockIcon, ChartColumnIcon, InboxIcon, ShapesIcon } from '@lucide/vue'
import { computed, type Component } from 'vue'
import { useShortcutKeys } from '@/lib/shortcut-keys'
import { useShownDeviceStore } from '@/stores/device'
import { useInboxStore } from '@/stores/inbox'
import { useScheduledStore } from '@/stores/scheduled'
import { useSessionsStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { PAGE_VIEWS, useUiStore } from '@/stores/ui'
import { useUpdatesStore } from '@/stores/updates'
import { useChatActions } from './useChatActions'

export interface SidebarPage {
  view: (typeof PAGE_VIEWS)[number]
  icon: Component
  name: string
  /** With what its marks say, for screen readers. */
  label: string
  /** Beside its name only where it says more. */
  hint?: string
  count?: number
  waiting?: boolean
}

/** What the sidebar leads to besides the chats, for the wide one (Sidebar) and the narrow one (SidebarRail). */
export function useSidebarNav() {
  const sessions = useSessionsStore()
  const settings = useSettingsStore()
  const ui = useUiStore()
  const updates = useUpdatesStore()
  const scheduled = useScheduledStore()
  const inbox = useInboxStore()
  const shown = useShownDeviceStore()
  const chat = useChatActions()
  const { keysOf } = useShortcutKeys()

  /**
   * The updates are a section of the settings: an update the automatic check found pulses on their
   * button, release notes still unread after an update get a dot. Either way the button then opens the
   * updates. One the user looked for themselves gets neither (`foundByUser`): they know of it.
   */
  const settingsHint = computed(() =>
    updates.hasUpdate
      ? `Version ${updates.state.next} ist verfügbar`
      : updates.unseen
        ? `Neu in Version ${updates.state.current}`
        : null,
  )
  const openSettings = () => ui.openSettings(updates.hasUpdate || updates.unseen ? 'updates' : undefined)

  const newChat = () => chat.newChat()
  /** The start page is where a new chat begins: its button shows it as the page on screen, as a chat's row does. */
  const onStartPage = computed(
    () => !shown.device && !(ui.view === 'chat' && sessions.active) && !PAGE_VIEWS.includes(ui.view) && settings.settings.setup.done,
  )

  const pages = computed<SidebarPage[]>(() => [
    {
      view: 'inbox',
      icon: InboxIcon,
      name: 'Posteingang',
      label: ['Posteingang', inbox.attention && `${inbox.attention} offen`, inbox.waiting && 'ein Chat wartet auf eine Antwort'].filter(Boolean).join(', '),
      hint: ['Was auf dich wartet', keysOf('nextWaiting') && `${keysOf('nextWaiting')} springt zum nächsten Chat, der wartet`].filter(Boolean).join(' · '),
      count: inbox.attention,
      waiting: !!inbox.waiting,
    },
    { view: 'artifacts', icon: ShapesIcon, name: 'Artefakte', label: 'Artefakte' },
    {
      view: 'scheduled',
      icon: CalendarClockIcon,
      name: 'Geplant',
      // What runs on its own is worth a glance: how many tasks are on.
      label: scheduled.activeCount ? `Geplant, ${scheduled.activeCount} aktiv` : 'Geplant',
      count: scheduled.activeCount,
    },
    { view: 'usage', icon: ChartColumnIcon, name: 'Verbrauch', label: 'Verbrauch' },
  ])

  return { settingsHint, openSettings, newChat, onStartPage, pages }
}
