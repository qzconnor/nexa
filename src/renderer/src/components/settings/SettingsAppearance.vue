<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue'
import { SETTING_RANGES } from '@shared/defaults'
import type { AppearanceSettings, WindowMaterial } from '@shared/types'
import { DEFAULT_ZOOM, normalizeZoom, ZOOM_STEPS } from '@shared/zoom'
import SegmentedControl from '@/components/common/SegmentedControl.vue'
import ThemeToolbar from '@/components/themes/ThemeToolbar.vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useClaudeManager } from '@/composables/useClaudeManager'
import { attempt } from '@/lib/errors'
import { CODE_FONT_FALLBACKS, RECOMMENDED_CODE_FONTS, RECOMMENDED_UI_FONTS, UI_FONT_FALLBACKS } from '@/lib/fonts'
import { supportsMaterial } from '@/lib/platform'
import { useSettingsStore } from '@/stores/settings'
import FontPicker from './FontPicker.vue'
import SettingField from './SettingField.vue'
import SettingsSection from './SettingsSection.vue'
import SliderControl from './SliderControl.vue'
import ThemePicker from './ThemePicker.vue'

const store = useSettingsStore()
const a = computed(() => store.settings.appearance)
// The hint at the Claude Manager's themes only while its files are there to import.
const claudeManager = useClaudeManager()

function set(patch: Partial<AppearanceSettings>): void {
  void attempt(() => store.update({ appearance: patch }), 'Speichern fehlgeschlagen')
}

/** A v-model for one appearance setting. */
function bind<K extends keyof AppearanceSettings>(key: K) {
  return computed({ get: () => a.value[key], set: (value: AppearanceSettings[K]) => set({ [key]: value } as Partial<AppearanceSettings>) })
}

/** What the sliders changed and hasn't been saved yet: saved once they rest, or when the page goes. */
let unsaved: Partial<AppearanceSettings> = {}
let restTimer: ReturnType<typeof setTimeout> | undefined
function saveRested(): void {
  clearTimeout(restTimer)
  const patch = unsaved
  unsaved = {}
  if (!Object.keys(patch).length) return
  void attempt(() => store.update({ appearance: patch }), 'Speichern fehlgeschlagen').finally(() => store.endPreview(patch))
}
onBeforeUnmount(saveRested)

/** A slider's v-model: every step shows at once (`previewAppearance`), saved once the slider rests. */
function bindSlider<K extends 'surfaceOpacity' | 'uiFontSize' | 'radius'>(key: K) {
  return computed({
    get: () => a.value[key],
    set: (value: AppearanceSettings[K]) => {
      const patch = { [key]: value } as Partial<AppearanceSettings>
      store.previewAppearance(patch)
      unsaved = { ...unsaved, ...patch }
      clearTimeout(restTimer)
      restTimer = setTimeout(saveRested, 300)
    },
  })
}
const theme = bind('theme')
const material = bind('material')
const keepMaterialActive = bind('keepMaterialActive')
const surfaceOpacity = bindSlider('surfaceOpacity')
const uiFontSize = bindSlider('uiFontSize')
const uiFont = bind('uiFont')
const codeFont = bind('codeFont')
const ligatures = bind('ligatures')
const radius = bindSlider('radius')
const chatWidth = bind('chatWidth')
const nestProjects = bind('nestProjects')
const compactNav = bind('compactNav')
// The select works with strings; the setting is a number.
const zoom = computed({
  get: () => String(normalizeZoom(a.value.zoom)),
  set: (value: string) => set({ zoom: Number(value) }),
})

const MATERIALS: { value: WindowMaterial; label: string }[] = [
  { value: 'mica', label: 'Mica' },
  { value: 'acrylic', label: 'Acryl' },
  { value: 'tabbed', label: 'Mica Alt' },
  { value: 'none', label: 'Aus' },
]
const CHAT_WIDTHS = [
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Breit' },
  { value: 'full', label: 'Voll' },
] as const
</script>

<template>
  <div class="flex flex-col gap-4">
    <SettingsSection
      anchor="appearance.theme"
      title="Theme"
      :description="claudeManager.found.value ? 'Farben für App und Code. Themes des Claude Managers lassen sich importieren.' : 'Farben für App und Code.'"
    >
      <template #actions><ThemeToolbar /></template>
      <ThemePicker v-model="theme" />
    </SettingsSection>

    <SettingsSection
      anchor="appearance.window"
      title="Fenster"
      :description="supportsMaterial ? 'Windows-11-Material hinter der App, Größe und Ecken.' : 'Größe und Ecken der Oberfläche.'"
    >
      <template v-if="supportsMaterial">
        <SettingField anchor="appearance.material" label="Material" description="Acryl ist am stärksten transparent, Mica übernimmt dezent die Farbe des Desktops.">
          <SegmentedControl v-model="material" :options="MATERIALS" aria-label="Material" />
        </SettingField>
        <SettingField anchor="appearance.keepMaterial" label="Auch im Hintergrund" description="Das Material bleibt, wenn ein anderes Fenster im Vordergrund ist.">
          <Switch v-model="keepMaterialActive" :disabled="material === 'none'" />
        </SettingField>
        <SettingField anchor="appearance.surfaceOpacity" for="surface-opacity" label="Deckkraft der Flächen" description="Wie stark Inhalt, Karten und Sidebar das Material verdecken.">
          <SliderControl id="surface-opacity" v-model="surfaceOpacity" v-bind="SETTING_RANGES['appearance.surfaceOpacity']" :format="(v) => `${v} %`" />
        </SettingField>
      </template>
      <SettingField
        anchor="appearance.zoom"
        label="Skalierung"
        description="Vergrößert oder verkleinert die ganze Oberfläche. Strg + Plus und Strg + Minus ändern sie überall, Strg + 0 setzt sie zurück."
      >
        <Select v-model="zoom">
          <SelectTrigger class="min-w-32 bg-background/60" aria-label="Skalierung"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="step in ZOOM_STEPS" :key="step" :value="String(step)">{{ step === DEFAULT_ZOOM ? `${step} % (Standard)` : `${step} %` }}</SelectItem>
          </SelectContent>
        </Select>
      </SettingField>
      <SettingField anchor="appearance.radius" for="radius" label="Ecken" description="Rundung von Karten, Knöpfen und Dialogen.">
        <SliderControl id="radius" v-model="radius" v-bind="SETTING_RANGES['appearance.radius']" :format="(v) => `${v.toFixed(2)} rem`" />
      </SettingField>
    </SettingsSection>

    <SettingsSection anchor="appearance.font" title="Schrift" description="Schriftarten und Größe für Oberfläche und Code.">
      <SettingField anchor="appearance.uiFont" for="ui-font" label="Schriftart" description="Für Oberfläche und Nachrichten.">
        <FontPicker id="ui-font" v-model="uiFont" standard="Geist" :recommended="RECOMMENDED_UI_FONTS" :fallbacks="UI_FONT_FALLBACKS" />
      </SettingField>
      <SettingField anchor="appearance.uiFontSize" for="ui-font-size" label="Schriftgröße">
        <SliderControl id="ui-font-size" v-model="uiFontSize" v-bind="SETTING_RANGES['appearance.uiFontSize']" :format="(v) => `${v} px`" />
      </SettingField>
      <SettingField
        anchor="appearance.codeFont"
        for="code-font"
        label="Code-Schrift"
        description="Für Code in Antworten, Diffs, Dateien, Shell-Ausgaben und Werkzeugen."
      >
        <FontPicker id="code-font" v-model="codeFont" standard="Geist Mono" :recommended="RECOMMENDED_CODE_FONTS" :fallbacks="CODE_FONT_FALLBACKS" />
      </SettingField>
      <SettingField
        anchor="appearance.ligatures"
        for="ligatures"
        label="Ligaturen"
        description="Zeichenfolgen wie => oder != erscheinen als ein Zeichen (⇒, ≠), wenn die Schrift Ligaturen hat, z. B. JetBrains Mono, Fira Code oder Cascadia Code."
      >
        <Switch id="ligatures" v-model="ligatures" />
      </SettingField>
      <!-- The code font with its ligatures, without leaving the settings. -->
      <pre
        aria-hidden="true"
        class="overflow-x-auto rounded-lg border bg-(--code-bg) px-3 py-2 font-mono text-[0.85rem] leading-relaxed text-(--code-fg)"
      ><span class="text-(--syn-magenta)">const</span> <span class="text-(--syn-blue)">passt</span> = (a, b) => a !== b &amp;&amp; a >= <span class="text-(--syn-yellow)">0</span>
items.<span class="text-(--syn-blue)">filter</span>((x) => x.size &lt;= <span class="text-(--syn-yellow)">10</span>) <span class="text-(--syn-comment)">// -> ok</span></pre>
    </SettingsSection>

    <SettingsSection anchor="appearance.chat" title="Chat" description="Wie der Verlauf dargestellt wird.">
      <SettingField anchor="appearance.chatWidth" label="Breite" description="Wie breit Nachrichten und Eingabe höchstens werden. Normal und Breit wachsen auf großen Bildschirmen (4K, Ultrawide) mit, im selben Verhältnis wie auf Full HD.">
        <SegmentedControl v-model="chatWidth" :options="CHAT_WIDTHS" aria-label="Breite des Chats" />
      </SettingField>
    </SettingsSection>

    <SettingsSection anchor="appearance.sidebar" title="Seitenleiste" description="Wie Projekte und Chats links stehen.">
      <SettingField
        anchor="appearance.compactNav"
        for="compact-nav"
        label="Kompakte Navigation"
        description="Posteingang, Artefakte, Geplant und Verbrauch als Symbole in einer Reihe. Aus: untereinander mit Namen."
      >
        <Switch id="compact-nav" v-model="compactNav" />
      </SettingField>
      <SettingField
        anchor="appearance.nestProjects"
        for="nest-projects"
        label="Projekte nach Ordnern verschachteln"
        description="Ein Projekt im Ordner eines anderen steht als Unterprojekt darunter, Ordner ohne eigenes Projekt (z. B. „Produkte“) als aufklappbare Gruppe. Aus: alle Projekte eines Trenners untereinander."
      >
        <Switch id="nest-projects" v-model="nestProjects" />
      </SettingField>
    </SettingsSection>
  </div>
</template>
