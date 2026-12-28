import { NEXA_TOOL_CATEGORIES, type NexaToolCategoryId } from '@shared/nexa-tools'
import { SYNC_GROUPS } from '@shared/remote-sync'
import { SHORTCUTS, type CustomShortcut } from '@shared/shortcuts'
import type { SettingsSection } from '@/stores/ui'
import { containsTerms, searchText } from './search'

/**
 * Every card and row of the settings, for their search. `id` is the anchor the dialog puts on the
 * card or row (`anchor` of SettingsSection and SettingField); a test checks the components use only
 * these. `keywords` are other words people may look for, e.g. from the description.
 */

interface FieldDef {
  readonly id: string
  readonly label: string
  readonly keywords?: string
  /** Only shown on Windows, e.g. what needs the window material. */
  readonly windowsOnly?: boolean
}

interface SectionDef {
  readonly id: string
  readonly title: string
  readonly keywords?: string
  readonly fields?: readonly FieldDef[]
  /** Only while the Claude Manager's data is on this computer (its import). */
  readonly claudeManagerData?: boolean
  /** Only shown on Windows, with all its rows (the `nx` command). */
  readonly windowsOnly?: boolean
}

interface TabDef {
  readonly tab: SettingsSection
  readonly label: string
  readonly sections: readonly SectionDef[]
}

/** The settings of a CLI; the same rows for each. */
function cliFields<P extends string>(p: P) {
  return [
    { id: `${p}.enabled`, label: 'In Nexa nutzen', keywords: 'aktiv aktivieren deaktivieren einschalten ausschalten ausblenden verwenden' },
    { id: `${p}.model`, label: 'Modell', keywords: 'Standardmodell neue Chats Opus Sonnet Haiku GPT' },
    { id: `${p}.path`, label: 'Pfad zur CLI', keywords: 'Programm exe installiert finden PATH Ordner' },
    { id: `${p}.extraArgs`, label: 'Zusätzliche Argumente', keywords: 'Parameter Flags Optionen Kommandozeile Start' },
  ] as const
}

/** What this device shares with another it controls, a row each (`shared/remote-sync.ts`). */
function syncFields() {
  return SYNC_GROUPS.flatMap((group) =>
    group.items.map((item) => ({ id: `devices.sync.${item.key}` as const, label: item.label, keywords: `${group.label} ${item.keywords ?? ''}`.trim() })),
  )
}

/** A row per tool of Nexa's MCP server in a category, found by its name too (`browser_click`). */
function toolFields(category: NexaToolCategoryId) {
  return NEXA_TOOL_CATEGORIES.filter((c) => c.id === category).flatMap((c) =>
    c.groups.flatMap((group) =>
      group.tools.filter((tool) => !tool.needs).map((tool) => ({
        id: `tools.tool.${tool.name}` as const,
        label: tool.label,
        keywords: `${tool.name} ${tool.name.replace(/_/g, ' ')} ${group.label} ${tool.description}${tool.asks ? ' fragt nach' : ''}`,
      })),
    ),
  )
}

const KEY_WORDS = 'Tastatur Tasten Shortcut Hotkey Kürzel Tastenkombination belegen ändern anpassen'

const TREE = [
  {
    tab: 'general',
    label: 'Allgemein',
    sections: [
      {
        id: 'general.window',
        title: 'Fenster und Start',
        keywords: 'schließen beenden Hintergrund',
        fields: [
          {
            id: 'general.runInTray',
            label: 'Im Infobereich weiterlaufen',
            keywords: 'Tray Taskleiste Symbol Statusbereich ausblenden minimieren schließen weiterlaufen Hintergrund',
          },
          {
            id: 'general.launchAtLogin',
            label: 'Mit Windows starten',
            keywords: 'Autostart Anmeldung Login hochfahren Systemstart automatisch starten',
          },
          {
            id: 'general.confirmQuitRunning',
            label: 'Vor dem Beenden fragen, wenn noch etwas läuft',
            keywords: 'beenden schließen Rückfrage bestätigen laufende Chats Antworten Startbefehle abbrechen',
          },
        ],
      },
      {
        id: 'general.fileActivity',
        title: 'Aktivität im Dateibaum',
        keywords: 'Dateibaum Dateien Filter Aktivität Dauer Zeit wie lange verschwinden ausblenden Agent live gerade',
        fields: [
          { id: 'general.activityRead', label: 'Gelesen', keywords: 'lesen Read angesehen' },
          { id: 'general.activitySearch', label: 'Durchsucht', keywords: 'suchen Grep Glob Suche' },
          { id: 'general.activityWrite', label: 'Geschrieben', keywords: 'schreiben ändern bearbeiten Edit Write' },
          { id: 'general.activityCommit', label: 'Committet', keywords: 'Commit Git' },
        ],
      },
      {
        id: 'general.command',
        title: 'Befehl „nx“',
        keywords: 'nx Kommandozeile Terminal Explorer Adressleiste CLI starten',
        windowsOnly: true,
        fields: [
          { id: 'general.commandRegistered', label: 'Befehl einrichten', keywords: 'PATH installieren registrieren abmelden entfernen' },
          { id: 'general.nxReuseChat', label: 'Offenen Chat wiederverwenden', keywords: 'Ordner wechseln neuer Chat' },
        ],
      },
      {
        id: 'general.transfer',
        title: 'Einstellungen übertragen',
        keywords:
          'exportieren importieren Export Import sichern Sicherung Backup wiederherstellen anderer Computer neuer PC Umzug umziehen mitnehmen Datei JSON Themes vergleichen übernehmen',
      },
    ],
  },
  {
    tab: 'appearance',
    label: 'Darstellung',
    sections: [
      {
        id: 'appearance.theme',
        title: 'Theme',
        keywords: 'Farben Farbschema hell dunkel Design Aussehen',
        fields: [
          {
            id: 'appearance.customThemes',
            label: 'Eigene Themes',
            keywords: 'Theme erstellen bearbeiten Editor Farbwähler Color Picker anpassen kopieren importieren exportieren teilen JSON Datei löschen Ordner',
          },
        ],
      },
      {
        id: 'appearance.window',
        title: 'Fenster',
        keywords: 'Oberfläche Windows 11',
        fields: [
          { id: 'appearance.material', label: 'Material', keywords: 'Acryl Mica Transparenz durchsichtig Hintergrund', windowsOnly: true },
          { id: 'appearance.keepMaterial', label: 'Auch im Hintergrund', keywords: 'Material inaktiv Fokus Hintergrund', windowsOnly: true },
          { id: 'appearance.surfaceOpacity', label: 'Deckkraft der Flächen', keywords: 'Transparenz durchsichtig undurchsichtig Material', windowsOnly: true },
          { id: 'appearance.zoom', label: 'Skalierung', keywords: 'Zoom Größe vergrößern verkleinern Prozent Strg Plus Minus Oberfläche' },
          { id: 'appearance.radius', label: 'Ecken', keywords: 'Eckenradius abgerundet Rundung' },
        ],
      },
      {
        id: 'appearance.font',
        title: 'Schrift',
        keywords: 'Schriftarten Fonts Text',
        fields: [
          { id: 'appearance.uiFont', label: 'Schriftart', keywords: 'Font Schriftfamilie Oberfläche Nachrichten Text Geist Segoe Inter' },
          { id: 'appearance.uiFontSize', label: 'Schriftgröße', keywords: 'Text Größe Schrift' },
          {
            id: 'appearance.codeFont',
            label: 'Code-Schrift',
            keywords: 'Font Monospace Festbreitenschrift Programmierschrift Diffs Dateien Shell Werkzeuge Geist Mono Cascadia JetBrains Mono Fira Code Consolas',
          },
          { id: 'appearance.ligatures', label: 'Ligaturen', keywords: 'Code Schrift Zeichen verbinden Pfeil Ungleich JetBrains Mono Fira Code Cascadia Code' },
        ],
      },
      {
        id: 'appearance.chat',
        title: 'Chat',
        keywords: 'Verlauf Darstellung',
        fields: [{ id: 'appearance.chatWidth', label: 'Breite', keywords: 'schmal breit voll Spalte Nachrichten Layout Bildschirm Auflösung 4K Ultrawide' }],
      },
      {
        id: 'appearance.sidebar',
        title: 'Seitenleiste',
        keywords: 'Sidebar Projekte Liste',
        fields: [
          {
            id: 'appearance.compactNav',
            label: 'Kompakte Navigation',
            keywords: 'Symbole Symbolreihe Icons Menü Nav Posteingang Artefakte Geplant Verbrauch Neuer Chat Namen',
          },
          {
            id: 'appearance.nestProjects',
            label: 'Projekte nach Ordnern verschachteln',
            keywords: 'Unterprojekte Baum Ordner Gruppen einrücken flach Hierarchie Unterordner Trenner',
          },
        ],
      },
    ],
  },
  {
    tab: 'accounts',
    label: 'Accounts',
    sections: [
      {
        id: 'accounts.claude',
        title: 'Claude Code',
        keywords:
          'Account Konto Konten Login anmelden neu anmelden Profil wechseln Vorgabe Standard Abo Plan Max Pro Token setup-token API-Key Anthropic CLAUDE_CONFIG_DIR Konfigurationsordner hinzufügen entfernen Limits Usage Reihenfolge sortieren verschieben',
      },
      {
        id: 'accounts.codex',
        title: 'Codex',
        keywords:
          'Account Konto Konten Login anmelden neu anmelden Profil wechseln Vorgabe Standard Abo Plan ChatGPT Plus Pro OpenAI CODEX_HOME Konfigurationsordner hinzufügen entfernen Limits Usage Reihenfolge sortieren verschieben',
      },
      {
        id: 'accounts.antigravity',
        title: 'Antigravity CLI',
        keywords:
          'Account Konto Konten Login anmelden neu anmelden Profil wechseln Vorgabe Standard Google AI Studio API-Key GEMINI_API_KEY gemini-dir Keyring Konfigurationsordner hinzufügen entfernen Reihenfolge sortieren verschieben',
      },
      {
        id: 'accounts.logins',
        title: 'Logins',
        keywords:
          'Login Anmeldung Token Access-Token Refresh-Token abgelaufen Ablauf läuft ab erneuern Jetzt erneuern neu anmelden gültig OAuth Tabelle Übersicht',
        fields: [
          {
            id: 'accounts.keepLoginsFresh',
            label: 'Logins frisch halten',
            keywords: 'automatisch erneuern Token abgelaufen ruhende Accounts Limits Usage Wechsel Refresh-Token Sperre',
          },
        ],
      },
      {
        id: 'accounts.limit',
        title: 'Bei erreichtem Limit',
        keywords: 'Limit Usage Rate Limit erschöpft aufgebraucht Reset Kontingent Abo',
        fields: [
          {
            id: 'accounts.autoSwitch',
            label: 'Account automatisch wechseln',
            keywords: 'Account wechseln weitermachen fortsetzen nächster freier Reihenfolge warten Countdown Reset automatisch',
          },
          { id: 'accounts.continuePrompt', label: 'Nachricht zum Weitermachen', keywords: 'Mach weiter Prompt Text fortsetzen Reset Nachricht' },
        ],
      },
      {
        id: 'accounts.cliImport',
        title: 'Sessions der CLIs übernehmen',
        keywords:
          'Import importieren nachimportieren übernehmen Sessions Unterhaltungen Verlauf Terminal IDE VS Code Claude Code Claude Desktop Codex Desktop App vorhandene bestehende alte fortsetzen resume projects sessions Rollouts',
      },
      {
        id: 'accounts.import',
        title: 'Vom Claude Manager übernehmen',
        keywords: 'Claude Manager Signalbox Import importieren übernehmen migrieren Umzug Sessions Workspaces Projekte Unterordner Verlauf Prompts Themes',
        claudeManagerData: true,
      },
    ],
  },
  {
    tab: 'usage',
    label: 'Verbrauch',
    sections: [
      {
        id: 'usage.claude',
        title: 'Claude Code',
        keywords: 'Verbrauch Usage Limits Auslastung 5 Stunden Woche Reset Tokens Antworten Dashboard Statistik',
      },
      {
        id: 'usage.codex',
        title: 'Codex',
        keywords: 'Verbrauch Usage Limits Auslastung Monat Reset Tokens Antworten Dashboard Statistik',
      },
      {
        id: 'usage.antigravity',
        title: 'Antigravity CLI',
        keywords: 'Verbrauch Usage Limits Kontingent Quota Auslastung 5 Stunden Woche Reset Tokens Antworten Dashboard Statistik Google Gemini Antigravity agy',
      },
      { id: 'usage.days', title: 'Tokens pro Tag', keywords: 'Verbrauch Diagramm Chart Verlauf Tage Statistik Dashboard' },
    ],
  },
  {
    tab: 'providers',
    label: 'CLIs',
    sections: [
      {
        id: 'providers.defaults',
        title: 'Neue Chats',
        keywords: 'Standard Vorgabe erkennen prüfen installiert',
        fields: [
          { id: 'providers.provider', label: 'CLI', keywords: 'Claude Code Codex Antigravity agy Anbieter Standard' },
          { id: 'providers.permissionMode', label: 'Freigaben', keywords: 'Berechtigungen Rechte nachfragen erlauben automatisch Modus Plan' },
          { id: 'providers.projectId', label: 'Projekt', keywords: 'Standardprojekt Standard neue Chats Temp Ordner' },
        ],
      },
      { id: 'claude', title: 'Claude Code', keywords: 'Anthropic Claude Version Anmeldung Login Konto', fields: cliFields('claude') },
      { id: 'codex', title: 'Codex', keywords: 'OpenAI ChatGPT Version Anmeldung Login Konto', fields: cliFields('codex') },
      { id: 'antigravity', title: 'Antigravity CLI', keywords: 'Google Antigravity agy Gemini Version Anmeldung Login Konto ACP', fields: cliFields('antigravity') },
    ],
  },
  {
    tab: 'cliConfig',
    label: 'CLI-Konfiguration',
    sections: [
      {
        id: 'cliConfig.global',
        title: 'Globale MCP-Server',
        keywords: 'Alle CLIs global MCP Server teilen synchronisieren abgleichen angleichen überall jeder Account gleich Übersicht',
      },
      {
        id: 'cliConfig.target',
        title: 'Konfiguration',
        keywords: 'Einstellungen settings.json config.toml .claude.json .mcp.json mcp_config.json Datei Dateien Ordner Profil',
        fields: [
          { id: 'cliConfig.provider', label: 'CLI', keywords: 'Claude Code Codex Antigravity Gemini' },
          { id: 'cliConfig.account', label: 'Account', keywords: 'Konto Profil Konfigurationsordner CLAUDE_CONFIG_DIR CODEX_HOME' },
          { id: 'cliConfig.scope', label: 'Ebene', keywords: 'Nutzer Projekt Lokal global Bereich Scope' },
          { id: 'cliConfig.project', label: 'Projekt', keywords: 'Ordner Repository Arbeitsordner' },
        ],
      },
      {
        id: 'cliConfig.mcp',
        title: 'MCP-Server',
        keywords:
          'MCP Server Konnektoren Connectors Werkzeuge Tools hinzufügen bearbeiten entfernen stdio HTTP SSE Befehl URL Umgebungsvariablen Header Token Secrets',
      },
      {
        id: 'cliConfig.permissions',
        title: 'Berechtigungen',
        keywords:
          'Freigaben Rechte erlauben nachfragen verbieten allow ask deny Regeln Modus defaultMode Ordner additionalDirectories Sandbox approval_policy sandbox_mode Netzwerk',
      },
      {
        id: 'cliConfig.hooks',
        title: 'Hooks',
        keywords: 'Ereignisse Events Befehle Skripte automatisch PreToolUse PostToolUse Stop SessionStart Matcher vertrauen Trust',
      },
    ],
  },
  {
    tab: 'chat',
    label: 'Chat',
    sections: [
      {
        id: 'chat.history',
        title: 'Verlauf',
        fields: [
          { id: 'chat.showThinking', label: 'Gedanken anzeigen', keywords: 'Thinking Reasoning Denken Überlegungen' },
          { id: 'chat.collapseDiffs', label: 'Änderungen eingeklappt', keywords: 'Diffs Dateien schreiben bearbeiten Werkzeuge Tools zuklappen ausklappen aufklappen' },
          { id: 'chat.autoTitles', label: 'Titel vom Modell', keywords: 'Name Session benennen automatisch Überschrift Seitenleiste' },
          { id: 'chat.checkpoints', label: 'Checkpoints der Dateien', keywords: 'Zurückspulen Rewind Änderungen je Prompt rückgängig Stand Dateien wiederherstellen' },
        ],
      },
      {
        id: 'chat.processes',
        title: 'Prozesse',
        keywords: 'Speicher RAM Arbeitsspeicher Leistung',
        fields: [
          {
            id: 'chat.releaseIdleMinutes',
            label: 'CLI nach Ruhe beenden',
            keywords: 'Prozess beenden untätig Leerlauf Speicher RAM MCP-Server Claude Code Antigravity freigeben',
          },
        ],
      },
      {
        id: 'chat.input',
        title: 'Eingabe',
        keywords: 'Composer Nachricht schreiben',
        fields: [
          { id: 'chat.enterSends', label: 'Enter sendet', keywords: 'Strg+Enter Zeilenumbruch Tastatur senden Shortcut' },
          {
            id: 'chat.promptSuggestions',
            label: 'Vorschlag für den nächsten Prompt',
            keywords: 'Vorschläge Prompt Tab grau Eingabefeld nächster Schritt vorhersagen Claude Code',
          },
          { id: 'chat.spellcheck', label: 'Rechtschreibprüfung', keywords: 'Rechtschreibung Tippfehler Spellcheck unterstrichen rot Wörterbuch Korrektur Vorschläge Rechtsklick' },
          { id: 'chat.spellcheckLanguages', label: 'Sprachen der Rechtschreibprüfung', keywords: 'Rechtschreibung Wörterbuch Deutsch Englisch Sprache Spellcheck' },
          {
            id: 'chat.spellcheckWords',
            label: 'Eigenes Wörterbuch',
            keywords: 'Rechtschreibung Wörter hinzufügen ignorieren Ausnahmen Fachbegriffe Namen Spellcheck Liste entfernen',
          },
          { id: 'chat.shell', label: 'Shell für „!“', keywords: 'Ausrufezeichen Befehl Terminal Konsole PowerShell pwsh Git Bash cmd Kommandozeile Shell-Modus Startbefehle Dev-Server', windowsOnly: true },
          { id: 'chat.shellContinues', label: 'Nach „!“ weitermachen', keywords: 'Ausrufezeichen Befehl Shell-Modus Ausgabe Agent fortsetzen automatisch hab ich erledigt' },
        ],
      },
      { id: 'chat.templates', title: 'Prompt-Vorlagen', keywords: 'Vorlage Template Textbaustein Snippet Befehl Slash Platzhalter eigene Befehle speichern' },
      {
        id: 'chat.voice',
        title: 'Spracheingabe',
        keywords: 'Mikrofon diktieren sprechen Stimme Voice Speech to Text Transkription Strg+M',
        fields: [
          { id: 'chat.voiceMicrophone', label: 'Mikrofon', keywords: 'Spracheingabe Headset Gerät Audio Eingang Aufnahme USB' },
          { id: 'chat.voiceLanguage', label: 'Sprache', keywords: 'Spracheingabe Deutsch Englisch Diktat Erkennung' },
          { id: 'chat.voiceAutoStop', label: 'Automatisch beenden', keywords: 'Spracheingabe Pause Stille aufhören stoppen Aufnahme Ende erkennen' },
          { id: 'chat.voiceAutoSend', label: 'Automatisch abschicken', keywords: 'Spracheingabe senden absenden Enter freihändig Nachricht' },
          { id: 'chat.voiceAccount', label: 'Account', keywords: 'Spracheingabe Claude Anmeldung Login claude.ai' },
        ],
      },
      {
        id: 'chat.removal',
        title: 'Löschen',
        keywords: 'entfernen Speicherplatz',
        fields: [
          {
            id: 'chat.deleteCliConversations',
            label: 'Transkripte der CLIs mitlöschen',
            keywords: 'Papierkorb Unterhaltung Claude Code Codex Rollout Subagents Checkpoints Dateien',
          },
          { id: 'chat.cleanup', label: 'Chats aufräumen', keywords: 'alte große mehrere löschen Filter Alter Größe Speicherplatz' },
        ],
      },
    ],
  },
  {
    tab: 'shortcuts',
    label: 'Tastenkürzel',
    sections: [
      {
        id: 'shortcuts.chats',
        title: 'Chats',
        keywords: KEY_WORDS,
        fields: [
          { id: 'shortcuts.newChat', label: SHORTCUTS.newChat.label },
          { id: 'shortcuts.nextChat', label: SHORTCUTS.nextChat.label },
          { id: 'shortcuts.previousChat', label: SHORTCUTS.previousChat.label },
          { id: 'shortcuts.nextWaiting', label: SHORTCUTS.nextWaiting.label, keywords: 'Posteingang Frage Freigabe' },
          { id: 'shortcuts.chats.search', label: SHORTCUTS.chats.label },
        ],
      },
      {
        id: 'shortcuts.window',
        title: 'Fenster',
        keywords: KEY_WORDS,
        fields: [
          { id: 'shortcuts.commands', label: SHORTCUTS.commands.label, keywords: 'Palette' },
          { id: 'shortcuts.settings', label: SHORTCUTS.settings.label },
          { id: 'shortcuts.sidebar', label: SHORTCUTS.sidebar.label },
        ],
      },
      {
        id: 'shortcuts.chat',
        title: 'Im offenen Chat',
        keywords: KEY_WORDS,
        fields: [
          { id: 'shortcuts.find', label: SHORTCUTS.find.label },
          { id: 'shortcuts.files', label: SHORTCUTS.files.label },
          { id: 'shortcuts.team', label: SHORTCUTS.team.label },
          { id: 'shortcuts.terminal', label: SHORTCUTS.terminal.label },
        ],
      },
      { id: 'shortcuts.fixed', title: 'Fest', keywords: `${KEY_WORDS} Strg+1 F2 Entf Skalierung` },
    ],
  },
  {
    tab: 'tools',
    label: 'Nexa-Werkzeuge',
    sections: [
      {
        id: 'tools.server',
        title: 'Nexas MCP-Server',
        keywords: 'MCP Server Tools Werkzeuge Agents erlauben verbieten ausschalten einschalten eigene claude mcp add config.toml',
      },
      {
        id: 'tools.render',
        title: 'Diagramme, Charts und Tabellen',
        keywords: 'Mermaid Grafik Visualisierung rendern zeichnen MCP',
        fields: toolFields('render'),
      },
      {
        id: 'tools.browser',
        title: 'Browser neben dem Chat',
        keywords: 'Webseite Web testen Playwright Automatisierung MCP',
        fields: [
          { id: 'tools.noClaudeInChrome', label: 'Ohne „Claude in Chrome“', keywords: 'Chrome Erweiterung Extension Browser' },
          { id: 'tools.browserData', label: 'Browserdaten', keywords: 'Cookies Cache abmelden löschen Browser' },
          ...toolFields('browser'),
        ],
      },
      {
        id: 'tools.chat',
        title: 'Nachrichten zwischen Chats',
        keywords: 'Session senden weiterleiten durchsuchen Suche frühere Claude Codex Agenten MCP',
        fields: [
          ...toolFields('chat'),
          { id: 'tools.teams', label: 'Helfer starten', keywords: 'Team Koordinator Orchestrator Agents Multi Subagents Worktree' },
          { id: 'tools.teamConfirm', label: 'Vor dem Start fragen', keywords: 'Helfer Freigabe Aufteilung bestätigen' },
          { id: 'tools.teamHelpers', label: 'Gleichzeitig', keywords: 'Helfer Anzahl Obergrenze' },
          { id: 'tools.teamUsagePercent', label: 'Nur bis zu diesem Verbrauch', keywords: 'Helfer Limit Obergrenze Prozent' },
        ],
      },
      {
        id: 'tools.manage',
        title: 'Nexa ordnen',
        keywords: 'Projekte Trenner Sections verschieben umziehen Umzug archivieren löschen Papierkorb Programme schließen anhalten Standardprojekt MCP',
        fields: toolFields('manage'),
      },
      {
        id: 'tools.app',
        title: 'Rückfragen, Benachrichtigungen, Limits und Neu laden',
        keywords: 'Formular Frage notify Usage Verbrauch neu starten reload MCP',
        fields: toolFields('app'),
      },
    ],
  },
  {
    tab: 'notifications',
    label: 'Benachrichtigungen',
    sections: [
      {
        id: 'notifications.main',
        title: 'Benachrichtigungen',
        keywords: 'Mitteilungen Hinweise Windows Toast Glocke stumm stummschalten Ruhe',
        fields: [
          { id: 'notifications.enabled', label: 'Benachrichtigungen', keywords: 'an aus einschalten ausschalten Glocke Titelleiste' },
          { id: 'notifications.test', label: 'Ausprobieren', keywords: 'Test Beispiel' },
        ],
      },
      {
        id: 'notifications.events',
        title: 'Ereignisse',
        keywords: 'Agent Claude Codex',
        fields: [
          { id: 'notifications.onDone', label: 'Chat ist fertig', keywords: 'Antwort beendet abgeschlossen Fehler' },
          { id: 'notifications.minBusy', label: 'Erst nach längerer Arbeit', keywords: 'Mindestdauer Sekunden Dauer kurz' },
          { id: 'notifications.onInput', label: 'Agent braucht dich', keywords: 'Rückfrage Frage Erlaubnis Freigabe Plan Berechtigung warten' },
          { id: 'notifications.onLimit', label: 'Limit erreicht', keywords: 'Nutzungslimit Usage Reset gestoppt' },
          { id: 'notifications.onNearLimit', label: 'Limit fast verbraucht', keywords: 'Warnung Schwelle Usage Verbrauch Account 80' },
          { id: 'notifications.nearLimitPercent', label: 'Schwelle', keywords: 'Prozent Grenze Warnung 80' },
          { id: 'notifications.onLoginLost', label: 'Login abgelaufen', keywords: 'Anmeldung Account neu anmelden Token' },
          { id: 'notifications.fromAgents', label: 'Von den Agents', keywords: 'notify Werkzeug MCP Knöpfe Aktionen geplante Aufgaben' },
        ],
      },
      {
        id: 'notifications.hints',
        title: 'Hinweise',
        keywords: 'Art Weise',
        fields: [
          { id: 'notifications.when', label: 'Benachrichtigen, wenn', keywords: 'Hintergrund Vordergrund anderer Chat minimiert' },
          { id: 'notifications.preview', label: 'Vorschau', keywords: 'Inhalt Text Antwort Befehl Datenschutz' },
          { id: 'notifications.sound', label: 'Ton', keywords: 'Klang Sound stumm leise' },
          { id: 'notifications.flash', label: 'Taskleiste blinkt', keywords: 'Taskleiste blinken Fenster markieren' },
        ],
      },
      {
        id: 'notifications.phone',
        title: 'Aufs Handy',
        keywords: 'Push Smartphone iPhone Android Web-App PWA unterwegs nexa-server',
        fields: [{ id: 'notifications.push', label: 'Aufs Handy schicken', keywords: 'Push abwesend weg gesperrt immer' }],
      },
    ],
  },
  {
    tab: 'devices',
    label: 'Geräte',
    sections: [
      {
        id: 'devices.server',
        title: 'Verbindung mit nexa-server',
        keywords: 'Verbindung Server selbst gehostet Remote Fernsteuerung Kopplung koppeln Abmelden Trennen Namespace Sync',
        fields: [
          { id: 'devices.code', label: 'Code', keywords: 'Einladungscode Kopplungscode Einladung nexa1' },
          { id: 'devices.url', label: 'Adresse des Servers', keywords: 'URL HTTPS Domain' },
          { id: 'devices.name', label: 'Name dieses Geräts', keywords: 'Gerätename Rechner' },
        ],
      },
      {
        id: 'devices.list',
        title: 'Geräte',
        keywords:
          'Instanzen Gerät hinzufügen entfernen umbenennen ausblenden einblenden verstecken Seitenleiste Laptop Desktop PC Handy Tablet bestätigt Schlüssel Auslastung CPU Prozessor Kerne Arbeitsspeicher RAM Akku Batterie Netz Netzwerk Ping Speedtest Download Upload Uptime Laufzeit online',
        fields: [
          {
            id: 'devices.remoteEnabled',
            label: 'Fernsteuerung',
            keywords: 'Remote Control steuern mitlesen Prompts Freigaben Rückfragen Stufe Berechtigung erlauben einschalten aktivieren an aus',
          },
        ],
      },
      {
        id: 'devices.sync',
        title: 'Abgleich mit anderen Geräten',
        keywords: 'übertragen synchronisieren Sync gemeinsam teilen behalten Fernsteuerung Remote Control',
        fields: syncFields(),
      },
    ],
  },
  {
    tab: 'api',
    label: 'Lokale API',
    sections: [
      {
        id: 'api.server',
        title: 'Lokale API',
        keywords: 'HTTP REST Stream Deck Skripte Automation Server Token',
        fields: [
          { id: 'api.enabled', label: 'Einschalten', keywords: 'aktivieren an aus starten' },
          { id: 'api.port', label: 'Port', keywords: 'Netzwerk Adresse localhost 127.0.0.1' },
        ],
      },
      { id: 'api.endpoints', title: 'Endpunkte', keywords: 'Routen Dokumentation Docs OpenAPI Swagger Postman Schema SSE Events curl' },
    ],
  },
  {
    tab: 'updates',
    label: 'Updates',
    sections: [
      { id: 'updates.status', title: 'Updates', keywords: 'Version neue Aktualisierung herunterladen installieren neu starten suchen' },
      { id: 'updates.notes', title: 'Versionshinweise', keywords: 'Änderungen neu Changelog Release Notes Was ist neu GitHub' },
    ],
  },
  {
    tab: 'about',
    label: 'Info',
    sections: [
      { id: 'about.app', title: 'Nexa', keywords: 'Version Über Datenordner App-Daten Speicherort' },
    ],
  },
] as const satisfies readonly TabDef[]

type Section = (typeof TREE)[number]['sections'][number]
type Field = Extract<Section, { fields: unknown }>['fields'][number]
/** Anchor of a card or row of the settings. */
export type SettingsAnchor = Section['id'] | Field['id']

export interface SettingsEntry {
  id: SettingsAnchor
  kind: 'section' | 'field'
  tab: SettingsSection
  label: string
  /** The card a row is in. */
  section?: SettingsAnchor
  /** Where it is, for the quick open: the section of the dialog, and for a row its card. */
  path: string[]
  /** Text the search terms are tested against (see `searchText`). */
  text: string
}

/**
 * The cards and rows the settings show on this platform (`process.platform`), in their order;
 * `claudeManagerData`: whether the Claude Manager's data is there, for its import.
 */
export function settingsIndex(platform: string, claudeManagerData = true): SettingsEntry[] {
  const windows = platform === 'win32'
  const entries: SettingsEntry[] = []
  for (const tab of TREE as readonly TabDef[]) {
    for (const section of tab.sections) {
      if ((section.claudeManagerData && !claudeManagerData) || (section.windowsOnly && !windows)) continue
      entries.push({
        id: section.id as SettingsAnchor,
        kind: 'section',
        tab: tab.tab,
        label: section.title,
        path: [tab.label],
        text: searchText(section.title, section.keywords, tab.label),
      })
      for (const field of section.fields ?? []) {
        if (field.windowsOnly && !windows) continue
        entries.push({
          id: field.id as SettingsAnchor,
          kind: 'field',
          tab: tab.tab,
          label: field.label,
          section: section.id as SettingsAnchor,
          path: [tab.label, section.title],
          text: searchText(field.label, field.keywords, section.title, tab.label),
        })
      }
    }
  }
  return entries
}

export interface SettingsMatch {
  /** Cards and rows to show: the hits, every row of a card that is a hit, and the card of every row that is one. */
  ids: ReadonlySet<SettingsAnchor>
  /** Sections of the dialog with something to show, in their order, with how many hits. */
  tabs: Map<SettingsSection, number>
}

/** What of the settings matches the search terms (see `searchTerms`); null without terms. */
export function matchSettings(entries: readonly SettingsEntry[], terms: string[]): SettingsMatch | null {
  if (terms.length === 0) return null
  const hits = new Set(entries.filter((entry) => containsTerms(entry.text, terms)).map((entry) => entry.id))
  const ids = new Set<SettingsAnchor>()
  for (const entry of entries) {
    if (!hits.has(entry.id) && !(entry.section && hits.has(entry.section))) continue
    if (entry.section) ids.add(entry.section)
    ids.add(entry.id)
  }
  const tabs = new Map<SettingsSection, number>()
  for (const entry of entries) {
    if (hits.has(entry.id)) tabs.set(entry.tab, (tabs.get(entry.tab) ?? 0) + 1)
    else if (ids.has(entry.id) && !tabs.has(entry.tab)) tabs.set(entry.tab, 0)
  }
  return { ids, tabs }
}

/** The row of a shortcut; the card „Chats“ has the name the search of the chats would have. */
export const shortcutAnchor = (id: CustomShortcut): SettingsAnchor => (id === 'chats' ? 'shortcuts.chats.search' : `shortcuts.${id}`)
