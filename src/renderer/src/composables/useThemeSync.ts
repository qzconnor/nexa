import { computed, watchEffect, type Ref } from 'vue'
import { supportsMaterial } from '@/lib/platform'
import { keepLook, restoreLook, type CaptionLook } from '@/lib/start-look'
import { useSettingsStore } from '@/stores/settings'
import { useThemesStore } from '@/stores/themes'
import { applyTheme } from '@/themes/apply'

/**
 * Applies the selected theme to the document and the native caption buttons; until the settings and
 * themes are there (`ready`), the look of the last time (lib/start-look.ts).
 */
export function useThemeSync(ready: Readonly<Ref<boolean>>) {
  const store = useSettingsStore(null)
  const themes = useThemesStore()
  const theme = computed(() => themes.find(store.settings.appearance.theme))
  const last = restoreLook()
  const caption = computed<CaptionLook>(() =>
    last && !ready.value ? last : { symbolColor: theme.value.colors.foreground, dark: theme.value.mode === 'dark' },
  )

  watchEffect(() => {
    if (last && !ready.value) return
    const appearance = store.settings.appearance
    applyTheme(theme.value, appearance, supportsMaterial && appearance.material !== 'none')
    if (ready.value) keepLook(caption.value)
  })

  watchEffect(() => {
    void window.api.window.setTitleBarColors({ color: '#00000000', ...caption.value })
  })

  return { theme }
}
