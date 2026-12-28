# Roadmap

## Erledigt

- [x] Grundgerüst, Fenster, Themes (aus dem Claude Manager)
- [x] Provider-System mit Claude Code und Codex
- [x] Erkennung installierter CLIs mit Version und Anmeldung
- [x] Chat mit Markdown, Werkzeugzeilen, Diffs, Thinking, Todos, Turn-Fußzeile
- [x] Rückfragen im UI (Freigaben, Fragen, Plan, MCP-Formulare)
- [x] Agents mit Status und Seitenpanel
- [x] Wechsel zwischen Claude und Codex mit Kontextübergabe
- [x] Projekte und Sessions in der Sidebar
- [x] Nexa-MCP-Server mit Render-Werkzeugen und Systemprompt
- [x] Usage in der Titelleiste, Verbrauch in den Einstellungen
- [x] Lokale API mit SSE, `nx`-Befehl
- [x] Layout wie im Claude Manager (Rahmen und Inhalts-Panel)
- [x] Accounts und Profile: mehrere Konten je CLI (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), Verwaltung in den
      Einstellungen, Vorgabe je CLI, Wechsel im laufenden Chat mit Übernahme der Unterhaltung
- [x] Login im UI: `claude auth login` / `codex login` mit Link, Code-Eingabe und Status
- [x] Claude-Usage ohne laufende Session über die OAuth-Usage-Schnittstelle, Limits je Account
- [x] Automatischer Account-Wechsel am Limit (wie „Account wechseln“ im Claude Manager): Der Chat geht mit
      dem nächsten freien Account derselben CLI in der Reihenfolge der Accountliste weiter; der verlassene
      bleibt bis zu seinem Reset gesperrt; ohne freien Account wartet der Chat mit Countdown; „Am Reset
      fortsetzen“ auch ohne Wechsel; danach eine einstellbare Nachricht („Mach weiter“)
  - [x] Am Limit die anderen Accounts der CLI zum Weitermachen mit einem Klick („Weiter mit …“: wechseln
        und „Mach weiter“), auch API-Keys von Hand; ein aufgebrauchtes Budget eines API-Keys oder Gateways
        (Requesty, OpenRouter, LiteLLM) zählt als Limit
- [x] Dateien und Aktivität wie im Claude Manager: Dateibaum mit Git, angefasste Dateien, Diffs und
      Review-Kommentare als Panel neben dem Chat
- [x] Aktivität als Live-Anzeige: nur, woran der Agent gerade ist (Gelesenes verschwindet nach einer Minute,
      Geschriebenes nach fünf), mit Animation beim Kommen und Gehen; zeigen die Filter nichts, der ganze Baum
- [x] Eigener Browser aus dem Claude Manager als Panel rechts neben dem Chat, mit allen Browser-Werkzeugen
      im Nexa-MCP-Server (Claude und Codex) und im Systemprompt
- [x] Browser im Chat: was der Agent im Browser tut, als Karte mit Live-Bild der Seite (nur zum Zusehen);
      zum Bedienen in der Seitenleiste oder im Vollbild, die Karte pausiert solange
- [x] Agents und Shells im Hintergrund über dem Eingabefeld, Übersicht der Shells (laufend, Ausgabe, Beenden) neben dem Chat
- [x] Releases wie im Claude Manager: semantic-release auf `main`, Installer für Windows (mit `nx` im PATH),
      AppImage/deb/rpm für Linux, Auto-Update mit Versionshinweisen in den Einstellungen
- [x] Übernahme aus dem Claude Manager (Workspaces, Accounts, Sessions) bei der Einrichtung und in den Einstellungen
- [x] Übernahme aus dem Claude Manager vollständig und nachholbar: auch Workspace-Prompts (`cm_prompts.md` →
      `prompts.md`), eigene Themes sowie Namen und Pins schon übernommener Chats; erneut gelesen bietet sie
      einzeln an, was Nexa noch fehlt
- [x] Claude Manager deinstalliert: Seine Hinweise verschwinden; der Import bleibt, solange seine Daten da sind
- [x] Unterordner in Projekten: Chats arbeiten in einem Ordner des Projekts, die Sidebar zeigt ihn als Ebene
- [x] Tabellen mit Abständen, festem Kopf und Sortierung per Klick auf die Spalte
- [x] Standard-Account einer CLI ausgeblendet, sobald ein eigener Account da ist
- [x] Trenner in der Sidebar (wie die Workspaces im Claude Manager): eigene anlegen, Projekte und Trenner per
      Drag & Drop ordnen, ein Projekt zum Trenner machen
- [x] Schnellsuche und Befehlsliste in der Titelleiste wie im Claude Manager (Strg+Umschalt+A / Strg+Umschalt+P):
      Chats auch im Verlauf durchsuchen, Projekte, Befehle, Einstellungen; ersetzt die Suche der Sidebar
  - [x] Ein Chat aus der Schnellsuche zeigt sich in der Sidebar und blinkt kurz auf (Trenner, Projekt,
        Ordner und „N weitere“ klappen dafür auf, Filter, die ihn ausblenden, gehen weg)
- [x] Projektwahl auf der Startseite mit Suche und kurzen Pfaden (`~` für den Benutzerordner)
- [x] Eigene Auswahlfelder statt nativer `<select>` (Einstellungen, Plan-Modus, MCP-Formulare)
- [x] Änderungen an Dateien wie in den CLIs aufgeklappt, auch in zusammengefalteten Werkzeugfolgen
- [x] Chats in andere Projekte und Ordner verschieben, per Kontextmenü oder Drag & Drop (wie im Claude
      Manager); die CLI setzt die Unterhaltung im neuen Ordner fort
- [x] Nexas eigene Werkzeuge (`mcp__nexa__*`) im Chat als Teil der App statt als fremder MCP-Server;
      keine Kosten in Dollar mehr (Turn-Fuß, Verbrauch)
- [x] Dateiansicht über den ganzen Chat ohne Eingabefeld, „Schließen“ gut sichtbar und mit Esc; die Datei
      ist im Baum nach dem Schließen nicht mehr ausgewählt
- [x] Lange Chats öffnen schnell: ältere Nachrichten kommen erst beim Hochscrollen
- [x] Vervollständigung in der Eingabe: Befehle, Skills und MCP-Prompts der CLIs (`/`, bei Codex auch `$`),
      Dateien und Ordner des Projekts (`@`)
- [x] Andere Chats mit `#` nennen (`#Nexa-Server`, mit Leerzeichen `#"Code Review"`), solange die
      Chat-Werkzeuge an sind: vervollständigt wie `@`, im Eingabefeld und in der Nachricht markiert, ein Klick
      darauf öffnet den Chat (im Eingabefeld Strg+Klick); Nexa gibt dem Agenten dazu die ID des Chats mit, die
      er an `chat_send` und `chat_read` übergibt (gleiche Titel und spätere Umbenennungen stören nicht).
      Der Agent nennt Chats als Link `[Titel](nexa-chat:ID)`, in seiner Antwort ebenso markiert und klickbar
- [x] Modell, Denkaufwand (Schieberegler wie in der CLI), Ultracode und Freigaben hinter einem Zahnrad
- [x] Derselbe Login nur einmal: die Übernahme aus dem Claude Manager legt ihn nicht doppelt an, doppelte
      Accounts lassen sich in den Einstellungen zusammenführen
- [x] Zusammenfassen des Kontexts sichtbar: „Kontext wird zusammengefasst …“ mit Zeit, danach ein Trenner
      im Chat mit den Tokens vorher und nachher
- [x] Keine Pause vor der Antwort: „Arbeitet …“ bleibt, bis wirklich Text zu sehen ist (ein Antwortblock
      beginnt leer, Gedanken können ausgeblendet sein)
- [x] Kontext im Ring richtig: aus der letzten Antwort des Hauptchats statt aus der Summe aller Aufrufe eines
      Turns (das ergab z. B. 324 %); bei Claude Code gemessen an der Grenze aus seinen Einstellungen. Der
      Ring zählt während des Turns mit, Claude Code wird schon beim Start gefragt, und der letzte Stand
      bleibt über einen Neustart der CLI oder von Nexa
- [x] Kontext aufgeschlüsselt beim Hover über den Ring wie in Claude Desktop (Claude Code
      `get_context_usage`): Balken und Liste nach Art, Puffer fürs Zusammenfassen, frei, Werkzeuge bei Bedarf,
      aufklappbar MCP-Server, eigene Agents und Anweisungsdateien; Codex nennt nur die Summe
- [x] Nachrichten, während der Agent arbeitet: Sie warten wie in den CLIs blass unter dem Chat („Wartet“),
      bis der Agent sie aufnimmt, und stehen dann an dieser Stelle als normale Nachricht im Verlauf. In der
      Eingabe ein eigener Knopf dafür
  - [x] ↑ im Eingabefeld holt wartende Nachrichten zum Ändern zurück (wie in Claude Code); eine, die
        Claude Code verwirft, bleibt nicht mehr für immer auf „Wartet“
  - [x] Browser-Aktionen hängen nicht mehr ewig an einer Seite, die nicht fertig lädt (hängender
        Dev-Server), und ein Abbruch gibt den Browser für die nächste Aktion frei
- [x] Gedanken offen im Verlauf statt eingeklappt; stehen sie untereinander (nur Werkzeuge dazwischen),
      zeigt ein Block den neuesten und blendet ihn beim Wechsel über
- [x] Gedanken ohne Einklappen (ganz ausblenden weiter über „Gedanken anzeigen“); „Arbeitet …“ unter dem
      Chat schimmert mit seinem Spinner in der Akzentfarbe des Themes, alles andere wie bisher grau
- [x] „+“-Menü an der Eingabe wie in Claude Desktop statt der Büroklammer: „Dateien oder Fotos
      hinzufügen“ (Strg+U; Bilder hängen an, andere Dateien als `@`-Erwähnung), „Ordner hinzufügen“ (Claude
      `--add-dir`, Codex schreibbare Ordner; als Chips über der Eingabe), „Slash-Befehle“, „Konnektoren ›“
- [x] Zahnrad der Eingabe direkt links vom Senden-Knopf statt neben Account und CLI
- [x] Eingabe während der Arbeit des Agents wie sonst: kein gestrichelter Rahmen und kein eigener Knopf
      „In die laufende Antwort“ mehr, die Nachricht zeigt „Wartet“ im Chat
- [x] Angeheftete Chats wie im Claude Manager ganz oben über den Trennern („Angeheftet“, die neuesten
      zuerst, mit Projekt), zusätzlich weiter in ihrem Projekt; per Drag & Drop sortierbar
- [x] Rückfragen: Optionen untereinander statt zweispaltig; beantwortet stehen Fragen und Antworten
      untereinander und vollständig statt abgeschnitten in einer Zeile
- [x] `/clear` im selben Chat statt in einem neuen: Name, Pin und Platz bleiben, jede CLI fängt eine neue
      Unterhaltung an, ein Trenner „Kontext geleert“ steht im Verlauf. Was darüber steht, ist für keine CLI
      mehr Kontext und eingeklappt („Früheren Verlauf anzeigen“). Ein Titel vom Modell kommt mit dem ersten
      Prompt danach neu, ein eigener Name bleibt; `/new` legt wie bisher einen neuen Chat an
- [x] Shell-Modus mit `!` wie in Claude Code, für Claude und Codex: Nexa führt den Befehl im Ordner des
      Chats aus (Windows: PowerShell, Git Bash oder cmd nach Einstellung, sonst die Login-Shell), Ausgabe
      im Chat, Beenden; Schlüssel, Passwörter und Tokens in Befehl und Ausgabe werden durch •••• ersetzt,
      bevor sie gespeichert werden, und so bekommt der Agent sie mit dem nächsten Prompt. Auf der
      Startseite beginnt der Befehl einen neuen Chat
- [x] Nach einem `!`-Befehl macht der Chat von selbst weiter: Der Agent bekommt Befehl und Ausgabe (Geheimnisse
      maskiert), ohne dass man „hab ich“ schreiben muss; abschaltbar unter Chat › Eingabe
- [x] Chatbreite „Normal“ und „Breit“ wächst auf großen Bildschirmen (4K, Ultrawide) mit: rund 40 % bzw.
      54 % der Chatspalte wie auf Full HD, nie schmaler als bisher (`--chat-width` mit `cqw`)
- [x] Skalierung der ganzen Oberfläche von 67 % bis 200 % unter Einstellungen › Darstellung, mit Strg +
      Plus, Strg + Minus und Strg + 0 überall im Fenster (Hinweis mit „Zurücksetzen“). Titelleiste und
      Fensterknöpfe wachsen mit, die Seiten im Browser starten in derselben Größe. Die Einstellungen
      öffnen immer bei „Allgemein“
- [x] Eingeklappte Projekte, Ordner und Trenner zeigen, was ihre Chats tun: Spinner, solange einer
      arbeitet, dazu ein Punkt für eine Rückfrage, einen Fehler oder eine ungelesene Antwort
- [x] Der Kontextring an der Eingabe dreht sich, während die CLI den Kontext zusammenfasst
- [x] Bilder groß ansehen: Ein Klick auf ein angehängtes oder gesendetes Bild öffnet es über dem Fenster;
      Mausrad zoomt zum Zeiger, Ziehen verschiebt, Doppelklick wechselt zwischen eingepasst und vergrößert,
      Pfeiltasten blättern, „Mit dem Standardprogramm öffnen“ in der Leiste
- [x] Einzelne MCP-Server an- und ausschalten unter „Konnektoren“: Schalter mit Zustand, Werkzeugen und
      Suche, gilt für alle Chats des Projekts. Ungenutzte (nie angemeldete) wie in der CLI eingeklappt. Claude Code schaltet im laufenden Prozess um (`mcp_status`,
      `mcp_toggle`, gilt nur für den Prozess, daher wendet Nexa es bei jedem Start an); Codex über
      `mcp_servers.<name>.enabled` in der Konfiguration des Threads, ab dem nächsten Prompt
- [x] Prompt je Projekt und Trenner wie der Workspace-Prompt im Claude Manager: „Prompt …“ im
      Kontextmenü, der Text steht als `prompts.md` im Ordner. Jeder
      Chat darunter bekommt ihn zusätzlich, der äußerste zuerst (Claude `--append-system-prompt`, Codex
      `developerInstructions`), ab dem nächsten Start seiner CLI
- [x] Chat bleibt unten: Er folgt dem Neuen, bis man selbst nach oben scrollt. Vorher entschied der Abstand
      zum Ende beim Scroll-Ereignis, und kam dazwischen mehr als eine Zeile dazu (eine Werkzeugkarte, ein
      Codeblock), blieb die Ansicht mitten in der Session stehen
- [x] Chats mit Claude Code abgleichen: Was im Terminal (`claude --resume`) oder in Claude Desktop dazukam,
      übernimmt Nexa beim Öffnen des Chats, wenn das Fenster wieder in den Vordergrund kommt, und über „Mit
      Claude Code abgleichen“ im Menü des Chats; nur fertige Turns, mit einer Notiz „Außerhalb von Nexa
      weitergeführt“. Ist die Sitzung gerade woanders offen (`<config>/sessions/<pid>.json`), steht ein
      Hinweis über der Eingabe, und fertige Antworten von dort kommen alle paar Sekunden
- [x] Chat abzweigen: ein neuer Chat „… (Abzweig)“ mit dem ganzen Verlauf geht von hier aus weiter, der
      alte bleibt, wie er ist. Claude Code (`--fork-session`, `--resume-session-at` der letzten Antwort) und
      Codex (`thread/fork` bis zum letzten Turn) setzen eine Kopie ihrer Unterhaltung fort. Im Menü des
      Chats, im Kontextmenü der Seitenleiste, in der Befehlsliste und als `/fork [Name]` (`/branch`)
- [x] Prompts bearbeiten: der Stift links neben einem Prompt ändert ihn im Chat und schickt ihn neu; was
      danach kam, fällt weg. Claude Code (`--resume-session-at` der Antwort davor) und Codex (`thread/fork`
      bis zum Turn davor) setzen ihre Unterhaltung an der Stelle fort, die alte bleibt dem Chat bis zum
      Löschen. Auch während der Agent arbeitet: Senden bricht seine Antwort ab
- [x] Slash-Befehle, die die CLIs ohne Terminal nicht können, führt Nexa selbst aus, für Claude und Codex:
      `/clear` (`/reset`: Kontext im selben Chat leeren), `/new` (neuer Chat im selben Ordner mit denselben
      Einstellungen), `/diff` (alle
      Änderungen), `/rename`, `/model` und `/effort` (mit Namen gleich gesetzt, ohne das Zahnrad), `/plan`,
      `/permissions`, `/mcp` (Konnektoren), `/add-dir`, `/copy`, `/export`, `/status`, `/resume`, `/tasks`,
      `/login`, `/settings`, `/theme`, `/help`, `/exit`; bei Codex auch `/compact` (`thread/compact/start`)
      und `/usage`. Sie stehen zuerst in der Vervollständigung; ein ausgeschriebener Befehl läuft mit Enter
- [x] Chat als Markdown exportieren (Ordner, Branch, Modell, Zeitraum, Nachrichten nach Tagen) und letzte
      Antwort kopieren: im Menü des Chats, im Kontextmenü der Seitenleiste, in der Befehlsliste und als
      `/export` und `/copy`
- [x] Modellnamen: Claudes „Default“ heißt nach dem Modell, für das es steht („Standard (Opus 5.5)“,
      aus `resolvedModel`)
- [x] Systemfarben: `nativeTheme` folgt dem Modus des Themes (Mica, native Menüs, `prefers-color-scheme`
      der Seiten im Browser), schon beim Start
- [x] Suche im offenen Chat: Strg+F (auch im Menü des Chats und in der Befehlsliste), Enter und F3 zum
      nächsten Treffer, Umschalt dazu zum vorigen; alle Treffer markiert, der aktuelle stärker. Ältere
      Nachrichten, die noch nicht geladen sind, lädt „Alle laden“ für die Suche nach
- [x] Tastenkürzel: Strg+Tab und Strg+Umschalt+Tab zum nächsten und vorigen Chat der Seitenleiste,
      Strg+1–8 zu diesem, Strg+9 zum letzten, Strg+Umschalt+T neuer Chat im Projekt des offenen. In der
      Seitenleiste gehen die Pfeiltasten von Zeile zu Zeile und klappen Trenner, Projekte und Ordner auf
      und zu, Pos1 und Ende springen an den Anfang und ans Ende, die Menütaste und Umschalt+F10 öffnen das
      Kontextmenü
- [x] Benachrichtigungen: Windows-Meldung, wenn ein Chat fertig ist (ab einer Mindestdauer), eine
      Rückfrage hat oder an ein Limit stößt, auf Wunsch mit Vorschau; ein Klick öffnet den Chat. Ton,
      blinkende Taskleiste, „nur im Hintergrund“ oder „auch, wenn der Chat nicht offen ist“, Warnung ab
      einer Schwelle je Account (80 %), „Login abgelaufen“, Glocke in der Titelleiste zum Stummschalten
- [x] Im Infobereich weiterlaufen und mit Windows starten (Einstellungen „Allgemein“): Schließen blendet
      das Fenster nur aus, Chats, API und Benachrichtigungen laufen weiter; der Start bei der Anmeldung
      bleibt dann unsichtbar, bis man Nexa öffnet. Auch unter Linux (Statusbereich, XDG-Autostart)
- [x] Löschen samt Transkript der CLI: Die Unterhaltung in Claude Code oder Codex kommt mit Subagents und
      Checkpoints in den Papierkorb, aus jedem Account mit einer Kopie (abschaltbar unter Einstellungen →
      Chat). Gelöschte Chats verschwinden sofort und lassen sich 8 s lang zurückholen. „Chats aufräumen“
      filtert nach Projekt, Alter, Größe und Archiv und löscht mehrere auf einmal
- [x] Sessions der CLIs übernehmen ohne Claude Manager: Transkripte von Claude Code und Threads von Codex
      aus allen Accounts, nach Ordnern auf Projekte verteilt und auswählbar (Einrichtung, Einstellungen →
      Accounts, Befehlsliste). Der Verlauf kommt beim ersten Öffnen aus der CLI, der Chat geht in
      derselben Session weiter
- [x] Sessions aus Claude Desktop mit ihrer Struktur übernehmen: Namen, Archiv, Modell, Aufwand und Modus
      von dort, die Sessions ohne eigenen Ordner zusammen im Projekt „Claude Desktop“. Erneut gelesen
      kommt nur Neues dazu, in die Projekte von damals
- [x] „Plugins ›“ im „+“-Menü: die installierten Plugins der CLI für den Ordner mit Suche und Schalter, in
      den Einstellungen der CLI (Claude Code `claude plugin enable|disable`, laufende Chats laden mit
      `reload_plugins` neu; Codex `[plugins."<id>"] enabled`, ab dem nächsten Prompt). Unter „Konnektoren“
      fehlgeschlagene Server neu verbinden (`mcp_reconnect`, Codex `config/mcpServer/reload`), abgemeldete
      anmelden (`mcp_authenticate`, Codex `mcpServer/oauth/login`) und „Konnektoren verwalten“ (claude.ai
      bzw. `config.toml`)
- [x] Artefakte als eigener Eintrag unter „Neuer Chat“: Claudes Artefakte von claude.ai je Account mit
      Vorschaubild, Suche und Filtern; ein Klick zeigt sie im Browser-Panel des Chats, aus dem sie kamen
- [x] Automatische Titel: Nach dem ersten Prompt benennt das Modell den Chat. Claude Code nutzt dafür
      `generate_session_title`, Codex einen flüchtigen Thread. Der Titel gilt auch in der CLI, bei Codex
      über `thread/name/set`. Bis er da ist, steht die erste Zeile da. Ein eigener Name bleibt.
      Abschaltbar unter Einstellungen › Chat.
- [x] Accounts sortieren: am Griff einer Karte unter Einstellungen › Accounts ziehen oder mit den
      Pfeiltasten verschieben; in dieser Reihenfolge stehen sie überall. Hat eine CLI mehrere Accounts,
      zeigt die Sidebar am Chat einen Punkt in der Farbe seines Accounts (nur, wenn es nicht der Standard ist)
- [x] Prognose der Limits wie im Claude Manager: Aus den Messpunkten der letzten Zeit (eine Stunde beim
      5-Stunden-Fenster, ein Tag bei den Wochen) sagt jedes Fenster, wann das Limit beim jetzigen Tempo
      erreicht ist („Limit ≈ 17:45“, auch in der Titelleiste) oder wie voll es zum Reset ist; die Messpunkte
      überstehen einen Neustart (`usage-samples.json`)
- [x] Chats mit Codex abgleichen wie mit Claude Code: Was in der Codex-TUI, VS Code oder der Codex-App
      dazukam, kommt mit einer Notiz in den Chat (`thread/turns/list`), und ein Hinweis warnt, solange der
      Thread dort offen ist. Ein ruhender Codex-Chat gibt seinen Thread nach einer Minute frei, damit die
      TUI ihn öffnen kann
- [x] Nachrichten zwischen Chats (Einstellung „Nachrichten zwischen Chats“, aus bis man sie einschaltet):
      Die Agents erreichen über Nexas MCP-Server die anderen Chats beim Namen, auch umbenannte, auch von
      Claude zu Codex und zurück: `chat_list`, `chat_read`, `chat_send`, `chat_new`. Die Nachricht steht
      umrandet mit „Nachricht von …“ im Chat und nennt dem Agent den Absender zum Antworten; nach zehn
      Nachrichten zwischen Chats ohne den Nutzer ist Schluss
- [x] Helfer, die Grundlage für Teams (Einstellungen › Nexa-Werkzeuge › „Helfer starten“, aus bis man es
      einschaltet): Ein Agent startet mit `chat_new` Chats als seine Helfer, auf Wunsch im eigenen
      Worktree. Nexa meldet ihm gebündelt, wenn sie fertig sind, scheitern oder auf den Nutzer warten.
      Obergrenzen für gleichzeitige Helfer und Verbrauch, nur eine Ebene
- [x] Logins frisch halten (aus dem Claude Manager): abgelaufene Zugangs-Token ruhender Claude-Accounts
      erneuert Nexa unter der Sperre von Claude Code, abschaltbar; Tabelle „Logins“ in den
      Account-Einstellungen mit Ablauf und „Jetzt erneuern“. Codex erneuert seine selbst
- [x] Neuer Chat in einem Worktree (aus dem Claude Manager): Dialog mit Repository, Name und vorhandenen
      Worktrees; Nexa legt ihn mit Git an wie `claude --worktree` (`.claude/worktrees/<name>`, Branch
      `worktree-<name>`), für Claude Code und Codex, und räumt ihn beim Löschen des Chats weg, wenn nichts
      Neues darin ist
- [x] Werkzeuge der App für die Agents im Nexa-MCP-Server: `limits` (eigene Limits und die der anderen
      Accounts), `sessions_search` (frühere Chats durchsuchen, unter „Nachrichten zwischen Chats“)
- [x] `nx` wie `cm`: `-a <account>`, `-r [id]`, `-n`, `-- <args>` für die CLI, offenen Chat
      wiederverwenden, Befehl unter Einstellungen › Allgemein an- und abmelden
- [x] Startbefehle je Projekt (wie die Tab-Sets im Claude Manager, z. B. `npm run dev`) als Shells neben
      dem Chat, auf Wunsch automatisch mit dem ersten Chat des Projekts; beim Beenden von Nexa gestoppt
- [x] API-Beschreibung: OpenAPI unter `/openapi.json` und eine Doku-Seite unter `/docs`, aus einer
      Routentabelle, die der Server selbst nutzt
- [x] Schriftarten wählen (Oberfläche und Code, aus den installierten Schriften) und Ligaturen für Code
      ein- und ausschalten wie im Claude Manager
- [x] „Chat neu starten“ (Knopf oben rechts, Menü, Befehlspalette): Die CLI startet auf derselben
      Unterhaltung neu und übernimmt geänderte Nexa-Werkzeuge und Prompts; nach dem Umschalten der Werkzeuge
      bietet ein Toast das für den offenen Chat an. „Chat beenden“ (vorher „CLI beenden“, auch `/exit`)
      beendet die CLI und führt zur Startseite
- [x] Shell-Ansicht im Dock statt als Panel neben dem Chat: Die Shells stehen untereinander in der Karte
      „Shells“ über dem Eingabefeld, ein Klick klappt eine nach unten auf (immer nur eine) mit ganzem Befehl,
      Zustand, Ausgabe, Beenden und bei Startbefehlen Neu starten. Vom Befehl im Chat oder aus dem Kopf
      geöffnet, kommt sie aufgeklappt dazu. Eine Shell, die endet, bleibt offen; Klick oder Esc klappt zu
- [x] Terminal für den Nutzer rechts neben dem Chat (xterm, node-pty): Knopf im Kopf des Chats links von
      „Chat neu starten“ oder Strg+Ö. Die Shell der Einstellungen im Ordner des Chats und mit der Umgebung
      seines Accounts (`claude`/`codex` dort mit dessen Login), mehrere Tabs, verstellbare Breite, Farben
      und Schrift aus dem Theme. Läuft weiter, wenn man den Chat verlässt, und endet mit dem Chat oder Nexa
- [x] Beantwortete Rückfragen: die Antworten stehen unter ihren Fragen, nicht unter der Marke davor
- [x] Worktree-Chats wie `claude --worktree`: Sie zweigen vom Standard-Branch von `origin` ab (`origin/main`,
      vorher geholt, wenn das Repository seit einem Tag nicht geholt wurde) oder wahlweise vom aktuellen Stand
      des Ordners, vorbelegt mit `worktree.baseRef` von Claude Code. Ignorierte Dateien, die `.worktreeinclude`
      nennt (`.env` & Co.), kommen mit, der Dialog zeigt welche; auf Windows auch `.claude/settings.local.json`.
      Ein vorhandener Worktree ohne eigene Arbeit kommt beim Wiederbetreten auf den neuen Stand
- [x] Einstellungen exportieren und importieren wie im Claude Manager (Einstellungen › Allgemein,
      Befehlsliste): eine Datei mit den Einstellungen und den eigenen Themes, ohne Accounts und Logins. Der
      Import zeigt erst jede Änderung mit altem und neuem Wert und lässt einzeln wählen; was bestimmt, was
      startet oder was die Agents ohne Nachfrage dürfen, ist nicht vorgewählt. Was es auf dem Computer nicht
      gibt (Pfad zur CLI, Accounts, Schriften, Mikrofon, Git Bash) und ungültige Werte bleiben, wie sie sind,
      und werden genannt; eigene Themes kommen dazu. „Rückgängig“ im Toast nimmt alles zurück
- [x] Einstellungen der CLIs im UI (Einstellungen › CLI-Konfiguration): MCP-Server (Befehl, HTTP, SSE)
      hinzufügen, bearbeiten, entfernen und bei Codex ein- und ausschalten, Berechtigungen (Claude: Modus,
      Erlauben, Immer fragen, Verbieten, weitere Ordner; Codex: Freigaben, Sandbox, Netzwerk, schreibbare
      Ordner) und Hooks je Ereignis mit Matcher, Befehl und Zeitgrenze, bei Codex mit Vertrauen. Je CLI,
      Account und Ebene (Nutzer, Projekt, bei Claude auch Lokal), in den Dateien der CLIs selbst; Schlüssel
      in Variablen und Headern bleiben verborgen, was Nexa nicht kennt, bleibt erhalten. „Konnektoren
      verwalten“ führt dorthin, mit CLI, Account und Ordner des Chats
- [x] CLI-Konfiguration in Tabs (Alle CLIs und eine je CLI, darunter MCP-Server, Berechtigungen und Hooks)
      und globale MCP-Server: einmal anlegen oder einen vorhandenen global machen, Nexa trägt ihn in jede
      CLI und jeden Account ein und hält ihn gleich (Ändern und Entfernen gelten überall, neue Accounts
      bekommen ihn). Die Übersicht zeigt je Server und Account, wo er fehlt oder abweicht, und gleicht an
- [x] Antigravity CLI als dritte CLI statt Gemini CLI: Google hat Gemini CLI für private Konten
      eingestellt, Antigravity CLI (`agy`) ist der Nachfolger und spricht ebenfalls das Agent Client
      Protocol (`agy acp`, ein Prozess je Chat). Text, Gedanken, Werkzeuge mit Diffs und Befehlsausgabe,
      Aufgabenliste (`update_steps`), Rückfragen zu Werkzeugen, Pläne (`implementation_plan.md`) mit
      Freigabe, Modelle mit Denkstufen, Modi samt `auto` und „Volle Rechte“ (Neustart mit
      `--dangerously-skip-permissions`), Abbrechen, Fortsetzen ohne Wiedergabe (`session/resume`), Nexas
      MCP-Server, Anweisungen und Ordner-Prompts im Systemprompt (`_meta.antigravity.systemPrompt`).
      Accounts: der Google-Login des Systems (Schlüsselbund, mit Plan) und API-Keys mit eigenem Ordner
      (`--gemini-dir`). CLI-Konfiguration für `mcp_config.json`, `hooks.json` und die Berechtigungen.
      `nx --antigravity` bzw. `nx --agy`. Accounts und Chats von Gemini CLI aus Nexa 0.x übernimmt Nexa
      beim Start (Chats wechseln zur Standard-CLI, Gemini-Accounts fallen weg)
- [x] Chat in eigenem Fenster: das Symbol neben Terminal und Neustart im Kopf des Chats (auch im Menü
      „Mehr“, im Kontextmenü der Seitenleiste und in der Schnellsuche) löst den Chat in ein eigenes
      Nexa-Fenster, nur mit diesem Chat. Entwurf, Terminal und Browser kommen mit, auch wieder zurück
      (Symbol „Zurück ins Hauptfenster“ oder Schließen des Fensters). Die Seitenleiste markiert solche
      Chats, ein Klick holt ihr Fenster nach vorn. Größe und Lage merkt sich Nexa je Chat, offene Fenster
      kommen beim nächsten Start wieder. Meldungen, Blinken und `nx` gehen an das Fenster des Chats
- [x] „Jetzt senden“ an einer Nachricht, die wartet, während der Agent arbeitet: bricht den Turn ab, und
      die Nachricht geht sofort raus (Claude Code und Antigravity CLI; Codex nimmt sie ohnehin gleich auf)
- [x] Vorschlag für den nächsten Prompt bei Claude Code (`prompt_suggestion`): grau im leeren
      Eingabefeld, Tab übernimmt ihn; abschaltbar unter Einstellungen › Chat
- [x] Die ersten Ideen aus `IDEAS.md` („Zuerst“):
  - [x] Schneller und sparsamer: Renderer minifiziert, xterm und selten gebrauchte Dialoge erst bei Bedarf
        geladen; Markdown beim Streamen höchstens alle 80 ms und erst am Ende hervorgehoben; die Blöcke des
        Chats nicht mehr bei jedem Stück Text neu gebaut
  - [x] Claude Code und Antigravity CLI enden nach einer Ruhezeit (Einstellungen › Chat › Prozesse, ab
        Werk 15 Minuten), nicht solange Shells oder Agents im Hintergrund laufen
  - [x] Esc hält den Agenten an; Toasts oben rechts unter der Titelleiste statt über dem Senden-Knopf
  - [x] An jeder Antwort und jedem Prompt Uhrzeit und Kopieren, das Modell in der Fußzeile, wenn es
        wechselt, dazu Tagestrenner
  - [x] Rechtsklick auf Prompts, Antworten und Schritte: oben wann (und wie lange), darunter Kopieren
        (auch nur die Auswahl), Zitieren, Bearbeiten, Zurückspulen; dazu die Pfade darin (auch über
        Variablen des Befehls und `cd`) zum Öffnen, Zeigen im Explorer und Kopieren, gelöschte zum
        Kopieren und mit dem nächsten Ordner darüber, der noch da ist
  - [x] Aufrufe, die Nexa verschluckte: Claudes Aufgaben (`TaskCreate` & Co.) als Todo-Liste,
        `SendMessage` und `ListAgents` lesbar, `SubagentHandback` ausgeblendet; bei Codex der Plan, Warten,
        Prompts von Hooks, der Fortschritt von MCP-Werkzeugen und was die Websuche tut
  - [x] Rückfrage mit Formular (`ask_user` im Nexa-MCP-Server) für alle CLIs
  - [x] Rückfrage beim Beenden, wenn Chats arbeiten oder Startbefehle laufen (abschaltbar)
- [x] Kein Terminalfenster mehr beim Start durch das eigene Update von Antigravity CLI
- [x] Geplante Aufgaben (Idee aus Claude Desktop): Seite „Geplant“ unter „Artefakte“, je Aufgabe CLI,
      Account, Modell, Freigaben und Projekt; täglich, wochentags, an Wochentagen, monatlich, stündlich,
      einmalig oder nur von Hand. Jeder Lauf ist ein Chat (oder geht im selben weiter), verpasste Läufe
      holt Nexa einmal nach, Vorlagen für Überblick, Pull Requests, Tests, Abhängigkeiten und mehr
- [x] Offene Pull Requests unter der Eingabe (wie in Claude Code): der des Branches mit Stand von
      Checks und Review, sonst die Zahl, Liste zum Öffnen auf GitHub; über die GitHub CLI
- [x] Limits für geplante Aufgaben: läuft nur, solange der Verbrauch des Accounts (5 Stunden, Woche) in
      einem einstellbaren Bereich liegt, also unter einer Schwelle, über einem Punkt oder dazwischen; passt
      es nicht, fällt der Lauf aus oder wartet, bis es passt
- [x] Benachrichtigungen der Agents (`notify` im Nexa-MCP-Server): Toast im Fenster oder Meldung des
      Systems, ein Klick öffnet den Chat, bis zu drei Knöpfe, deren Wahl der Agent abwartet; abschaltbar
      unter Einstellungen › Benachrichtigungen
- [x] Rechtschreibprüfung in der Eingabe und allen Textfeldern: Rechtsklick mit Vorschlägen, „Zum
      Wörterbuch hinzufügen“ und Bearbeiten-Befehlen (`window/edit-menu.ts`). Geprüft wird ab Werk in
      Systemsprache und Englisch, abschaltbar und mit eigenen Sprachen unter Einstellungen › Chat › Eingabe.
- [x] Eigene Rechtschreibprüfung statt der von Chromium (`main/spellcheck`): Hunspell als WebAssembly mit
      mitgebrachten Wörterbüchern für Deutsch und Englisch, auf jedem System gleich, mit zusammengesetzten
      Wörtern. Vorschläge aus allen Sprachen in einer Liste, nach Tippfehlern (Nachbartaste, vertauschte
      Buchstaben, ausgeschriebene Umlaute) und der Sprache des Absatzes geordnet. Eigenes Kontextmenü im Stil
      der App (`EditMenu.vue`) mit „Ignorieren“ und Markdown als Symbolen; eigenes Wörterbuch und ignorierte
      Wörter unter Einstellungen › Chat › Eingabe.
- [x] Nexa-Werkzeuge als eigener Reiter der Einstellungen: je Kategorie ein Schalter, darunter jedes
      Werkzeug des Nexa-MCP-Servers einzeln (auch `limits`, `ask_user` und `notify`), die Browser-Werkzeuge
      in aufklappbaren Gruppen mit eigenem Schalter; was aus ist, listet der Server nicht und lehnt Aufrufe ab
      (`shared/nexa-tools.ts`, `tools.disabled`)
- [x] Nexa ordnen (Schalter „Nexa ordnen“ unter Einstellungen › Nexa-Werkzeuge): Agents legen Projekte und
      Trenner an, benennen sie um, ändern ihren Ordner, entfernen sie und setzen das Projekt für neue Chats;
      sie verschieben Chats (samt Unterhaltung von Claude Code), archivieren und löschen sie nach einer
      Checkliste im Chat. Dazu:
  - [x] Projekt umziehen (`project_relocate`): Ordner verschieben (auch über Laufwerke), Chats, Projekte
        und Trenner anpassen, Projektordner von Claude Code samt Memory umbenennen, `.claude.json` und die
        Vertrauenseinträge von Codex umschreiben, Git-Worktrees reparieren; mit Probelauf und Rückbau
  - [x] Umzug robuster (Fehlerbericht Workspace-Umzug): Projektordner von Claude Code mit Leerzeichen und
        anderer Groß- und Kleinschreibung finden, keine fremden mehr zusammenführen, auf einen vorhandenen
        Datei für Datei ohne Überschreiben; MCP-Server in `.claude.json`, `.mcp.json` und Codex,
        `safe.directory` und `includeIf` in Git, Worktrees in beide Richtungen; wer den Ordner hält, mit PID
        und Chat, Terminals und MCP-Server von Nexa zum Beenden im Formular
  - [x] Prüfen (`project_check`): Ordner und Transkript jedes Chats, Git-Repos und verlorene Worktrees,
        mit `repair`; läuft auch am Ende jedes Umzugs
  - [x] `chat_move` mit dem Ordner in der Schreibweise der Festplatte und Memory zum Mitnehmen,
        `section_create` mit `createFolder`
  - [x] Ruhe herstellen (`chats_pause`): die CLIs der anderen Chats beenden und danach weiterlaufen lassen
  - [x] In den Papierkorb und Programme schließen, jeweils nach einer Checkliste
  - [x] Auf gekoppelten Geräten: Projekte und Chats dort ordnen (`manage.run`), gefragt wird hier
  - [x] Zweiter Fehlerbericht zum Umzug: abweichende Memory-Dateien unter eigenem Namen samt Zeile in
        `MEMORY.md`; nur andere Groß- und Kleinschreibung auch für Codex und die `.git`-Dateien der
        Worktrees; kein leerer Zielordner nach einem Rückbau; Junctions und Links von außen neu gesetzt;
        `project_check` mit Repos in Repos und Worktrees außerhalb, reparierte Chats als passend gezählt;
        Halter über ihren Arbeitsordner (PEB); `programs_close` ohne falschen Fehler, Eltern zuerst;
        `section_create` holt Projekte aus allgemeineren Trennern; `chat_move` behält mit nur `project` den
        Ordner, speichert eine neue Schreibweise und nimmt das Memory mit, wenn es sonst niemand nutzt;
        `chat_delete` lässt keinen leeren Projektordner von Claude Code zurück
- [x] Unterprojekte in der Seitenleiste („Projekte nach Ordnern verschachteln“, Einstellungen ›
      Darstellung › Seitenleiste): ein Projekt im Ordner eines anderen steht darunter, Ordner dazwischen
      ohne Projekt werden aufklappbare Gruppen mit „+“ für einen neuen Chat oder ein Projekt im Unterordner;
      zugeklappt die Summe der Chats und ihr Zustand; Knoten mit allem darunter ziehen; `project_list` als
      Baum, `project_update` mit `after` und `position`
- [x] Behoben: Was in einer offenen Rückfrage gewählt oder eingetragen war (Optionen, Antworten, Formular,
      Änderungswünsche am Plan, Grund einer Ablehnung), ging beim Wechsel in einen anderen Chat verloren
      (`stores/answer-drafts.ts`)
- [x] Projekt für neue Chats einstellbar (Einstellungen › CLIs › Neue Chats) statt immer des ersten
- [x] Freigaben ab Werk „Auto“ (Codex: „Dateien bearbeiten“), wie in den CLIs
- [x] `ask_user` ohne Abbruch nach 5 Minuten (Fortschritt über den MCP-Server, Zeitlimit von einem Tag),
      Checklisten mit bis zu 2000 Zeilen, Formulare auch auf anderen Geräten beantworten
- [x] `nexa_reload`: der Agent startet seine CLI selbst neu, wenn Werkzeuge oder Einstellungen fehlen
- [x] Frühere Prompts mit ↑ und ↓ im Eingabefeld; den Vorschlag der CLI nimmt auch →
- [x] Zu einem Prompt springen: Die Sprechblase im Kopf des Chats listet die gesendeten Prompts seit dem
      letzten `/clear` (gekürzt, neueste oben, der gerade sichtbare markiert) mit Suche im ganzen Text;
      einer gewählt, gleitet der Chat zu ihm und hebt ihn kurz hervor, auch aus älteren, noch nicht
      gerenderten Seiten
- [x] Agents und Shells im Hintergrund in der Seitenleiste (Kreisel am Chat, die Anzahl im Tooltip); die
      Farbe des Accounts als Punkt am Logo der CLI
- [x] Behoben: Claude Code fand in Nexa-Chats seine Artifact-Werkzeuge nicht (für SDK-Starts ab Werk aus)
- [x] Behoben: „Außerhalb von Nexa weitergeführt“ nach einem Turn, dessen letzte Antwort Claude Code erst
      nach dem Ende ins Transkript schrieb; ein Chat mit Agent im Hintergrund verlor dabei seine CLI und
      damit dessen Rückfragen
- [x] Durchsicht vom Dezember 2026 (`REVIEW-2026-12.md`): alle Bugs (B1–B12) und Punkte der Oberfläche
      (O1–O25) behoben
  - [x] Stoppen, Löschen und Neustarten, während die CLI startet; Effort, Ultracode und Account ändern,
        ohne den Turn abzubrechen
  - [x] Nach Stopp und Absturz: Text gespeichert, Werkzeuge, Subagents und Rückfragen abgeschlossen,
        Aufgaben nach dem Turn und Pausen abgeräumt; Esc ohne Turn, späte Zeilen der CLI, zurückgezogene
        Fragen von Codex
  - [x] Transkript atomar geschrieben, ohne jeden Schritt der Subagents
  - [x] Zurückspulen: Repositorys im Ordner, bearbeitete Prompts, ein Ordner ohne Checkpoint
  - [x] Eingabe: Prompt nach einem Fehler zurück im Feld, Entwurf der Startseite, `!` nur getippt, Dateien
        ziehen und einfügen als Erwähnung, „Wird angehalten …“, Platzhalter bei offener Rückfrage
  - [x] Rückfragen von Subagents im Hauptchat, Fragekarten per Tastatur, Nachfrage bei Feedback zum Plan
  - [x] Ein Menü für Kopf und Seitenleiste, Archivieren mit „Rückgängig“, Tastenkürzel in Tooltips und in
        der Hilfe der Schnellsuche, Aktionen bei Fehlern und Limits, „Chat“ statt „Session“
- [x] Geräteseite überarbeitet: Symbole nach Art (PC, Laptop, Handy, Tablet, Browser), online seit,
      Prozessor mit Kernen, Speicher, Akku, Ping, Verkehr gerade und Speedtest je Gerät (`device.info`,
      `device.speedtest`); Fernsteuerung mit Stufe direkt in der Zeile jedes Geräts, Verbindung in einer
      Zeile; die Angaben in kurz auch in der Karte über einem Gerät in der Seitenleiste
- [x] `/btw <Frage>` für Claude Code: Nebenfrage auch während der Agent arbeitet, Antwort über dem
      Eingabefeld, nicht im Verlauf (`REVIEW-2026-12.md`, F5)
- [x] Seitenleiste ruhiger: Seiten als Symbolreihe unter „Neuer Chat“ (abschaltbar), ein Symbol je Projekt (der Pfeil beim
      Darüberfahren), gelesene Chats gedämpft, Akzentstreifen am offenen Chat, „Projektordner öffnen“ im
      Kontextmenü eines Chats
- [x] Seitenleiste bedienen: Breite ziehbar (Doppelklick setzt zurück), Strg+B klappt sie zu einer schmalen
      Leiste mit Symbolen und den wichtigen Chats ein, „Alle“/„Aktiv“ immer im Blick (auch für „Angeheftet“),
      Projekte ohne neue Chats seit 30 Tagen hinter einer Zeile, Karte zum Chat beim Darüberfahren, „Archiv“
      am Ende, F2 (Umbenennen in der Zeile) und Entf
- [x] Branch-Chip: Liste der Branches beim Darüberfahren (nur zum Ansehen), ein Klick öffnet den
      ausgecheckten Branch beim Hoster statt der Startseite des Repositorys
- [x] Menü „Mehr“ im Kopf des Chats entschlackt: ohne Überschriften und ohne, was eigene Knöpfe und
      Tastenkürzel schon tun (Umbenennen per Doppelklick, eigenes Fenster, Neustart, Suche mit Strg+F,
      Antwort kopieren, Ordner und Startbefehle in der Titelleiste)
- [x] Aktivität am Knopf der eingeklappten Dateileiste in den Farben der Werkzeuge, wie im Claude Manager
- [x] Seitenleiste, Ansicht „Zuletzt“: alle Chats nach Zeit (Heute, Gestern, Letzte 7 Tage, Älter), quer
      über die Projekte
- [x] Lesezeichen an Prompts und Antworten, mit Liste neben den gesendeten Prompts, auch über Chats hinweg
- [x] Prompt-Vorlagen mit Platzhaltern: als eigener Befehl (`/name`), im „+“-Menü, `/templates` und
      `/save-template`, verwaltet unter Einstellungen › Chat
  - [ ] Vorlagen je Projekt, Platzhalter für Datei und Auswahl
- [x] Tastenkürzel anpassen (Einstellungen › Tastenkürzel): eigene Tasten, abschalten, zurücksetzen
- [x] Schmales Fenster: Dem Chat bleiben neben Terminal und Browser 360 px, unter 1000 px klappt die
      Seitenleiste ein und öffnet sich über dem Chat
- [x] Lange Prompts eingeklappt, Fehler der CLI als Karte, Dateien auf den ganzen Chat ziehen, zuletzt
      benutzte Projekte und Kürzel auf der Startseite
- [x] Oberfläche vereinheitlicht: Tooltips an allen Icon-Knöpfen, deutsche Texte auch für Screenreader,
      Schriftgrößen als Tokens, mehr Kontrast; `ui-consistency.test.ts` achtet darauf
- [x] Chat in eigenem Fenster: Das Hauptfenster hält den Chat nicht mehr ein zweites Mal (Speicher und
      Ruckler bei langen Chats)

## Als Nächstes

- [ ] **Team-Panel je Chat** (die Grundlage steht: ARCHITECTURE.md, „Helfer“): Knopf „Team“ im Kopf des
      Chats wie Terminal und Browser, mit Zahl der Helfer und Punkt, eigenes Tastenkürzel; links der
      Koordinator, rechts die Helfer nach Zustand. Öffnet sich beim ersten Helfer einmal selbst und merkt
      sich seinen Stand je Chat. Dazu „Allein/Team“ auf der Startseite, `/team`, Freigabe der Aufteilung vor
      dem Start und die Helfer unter ihrem Koordinator in der Seitenleiste.
- [ ] **`/btw` für Codex und Antigravity CLI**: Codex über `thread/sample` (experimentell, dazu
      `capabilities.experimentalApi` bei `initialize`; PROTOCOLS.md, „Nebenfrage“), Antigravity über eine
      Kopie der Unterhaltung wie beim Abzweigen.
- [ ] **Geräteinfos in der PWA** (im Chat „Nexa-Server“): dieselbe Geräteseite und Karten, und die
      Web-App antwortet selbst auf `device.info` mit den Angaben ihres Browsers.

- [ ] **Portweiterleitung über den nexa-server**: den Port eines Dev-Servers eines anderen Geräts hier
      unter `127.0.0.1:<port>` öffnen, etwa den Vite-Server des Desktops auf dem Laptop. Der Tunnel läuft in
      der App über neue `rc.`-Arten im Remote Control (die Verbindung reicht nur `rc.*` weiter), der Server
      muss dafür nichts lernen. Was zu beachten ist:
  - Grenzen des Servers je Verbindung: 100 Nachrichten pro Sekunde (Burst 200), danach `rate-limited`
    ohne `id`; höchstens 1 MiB je Nachricht, nur Text-JSON (Daten also base64); ab 16 MiB Puffer beim
    Empfänger `busy`. Die Nachrichten eines Geräts gehen der Reihe nach durch einen Kanal, zusammen mit den
    Ereignissen der Chats. Also kleine Stücke, Gutschriften (Flusskontrolle) und ein Takt, damit ein großer
    Download die Chats nicht ausbremst.
  - Sicherheit: nur mit der Stufe „Alles“, auf dem freigebenden Gerät eine Liste erlaubter Ports, dort nur
    zu `localhost`; das steuernde Gerät bindet nur `127.0.0.1`.
  - Am Server (im Chat „Nexa-Server“) ginge es besser: `id` in `rate-limited`-Fehlern, Binärframes,
    höhere Grenzen für Tunnel. Später eine direkte Verbindung (WebRTC) mit dem Server nur als Vermittler.

- [ ] **Nachrichten an Claude-Sitzungen außerhalb von Nexa** (Terminal, VS Code) über das Peer-Protokoll
      von Claude Code (`PROTOCOLS.md`, „Nachrichten zwischen Sitzungen“). Senden ist einfach, für Antworten
      müsste Nexa eine eigene Pipe anmelden. Für Codex außerhalb von Nexa erst prüfen, ob die Queue
      (`thread/queue/*`) einen Thread erreicht, den die TUI hält. Und prüfen, wie Nachrichten ankommen, die
      eine Claude-Sitzung von außen per `SendMessage` an einen Chat von Nexa schickt, und sie als solche zeigen.

- [ ] **Sites von Codex** auf der Seite „Artefakte“, sobald der App-Server sie herausgibt (0.169 und 0.172
      haben keine Methode dafür).
- [x] Claudes Artefakte umbenennen, löschen und auf claude.ai anpinnen wie im Claude Manager, mit Filter
      „Angepinnt“.

## Aus dem Claude Manager

Was der Claude Manager kann und Nexa noch fehlt (Dateien unter `claude-manager/src/`).

- [ ] **Übersicht aller Chats nach Zustand** (wartet auf dich, arbeitet, fertig) mit der offenen Frage,
      dem laufenden Werkzeug, Kontext und Limit je Karte (`OverviewView.vue`, `lib/overview.ts`,
      `lib/attention.ts`).
  - [x] Strg+Umschalt+J springt zum nächsten Chat, der auf dich wartet, auf allen Geräten in der
        Reihenfolge des Posteingangs; auch als Befehl in der Schnellsuche.

## Später

- [ ] **Nexa ordnen, was noch fehlt**:
  - [ ] Passwörter einmalig abfragen, ohne dass sie im Verlauf oder beim Agent landen (ein Feld, dessen Wert
        Nexa nur an einen Befehl weitergibt)
  - [ ] Befehle als Administrator über die Rückfrage von Windows (UAC), etwa für Ordner unter
        `Program Files`
  - [ ] Agents im Hintergrund in der Seitenleiste einzeln zeigen und öffnen, nicht nur ihre Zahl

- [ ] **Rechtschreibprüfung, was noch fehlt** (`main/spellcheck`):
  - [ ] Weitere Sprachen als Wörterbücher zum Nachladen (die Pakete `dictionary-*`), statt alle mitzuliefern
  - [ ] Die Lizenztexte der Wörterbücher mitliefern (Deutsch: GPL-2.0/GPL-3.0, Englisch: MIT und BSD,
        `hunspell-wasm`: MPL-1.1/GPL/LGPL), etwa unter Einstellungen › Über
  - [ ] Unter macOS und Linux ausprobieren (`webFrame.setSpellCheckProvider` mit `spellcheck: false`)

- [ ] **Menü des Symbols im Infobereich gestalten** (`main/window/tray.ts`). Farben, Schrift, Abstände und
      Ecken des nativen Menüs zeichnet das System selbst; Nexa bestimmt dort nur hell oder dunkel.
  - [x] Eigenes Menü unter Windows (`window/tray-menu.ts`, `ARCHITECTURE.md`): rahmenloses Fenster am
        Zeiger, in der Arbeitsfläche gehalten, Theme-Tokens, Acrylic aus den Einstellungen (sonst die
        Menüfarbe des Themes), kleine runde Ecken über `DwmSetWindowAttribute`. Inhalt: Chats, die warten
        oder arbeiten (ein Klick öffnet sie), „Neuer Chat“, Schalter der Benachrichtigungen, „Nexa öffnen“,
        „Beenden“; Pfeiltasten, Esc. Die Seite startet, sobald der Zeiger über dem Symbol ist. Geprüft
        mit einem per Code geöffneten Menü (dunkles und helles Theme, Acrylic, Ecken). Ungeprüft: der
        echte Rechtsklick (bekommt das Fenster den Fokus, sonst schließt `blur` es nie), Taskleiste oben
        oder seitlich, Symbol im Überlaufbereich, Bildschirme mit verschiedener Skalierung.
  - [x] Limits der Accounts im eigenen Menü: je angemeldetem Account die Fenster des Modells, mit dem neue
        Chats starten, wie in der Titelleiste (Antigravity: die Gruppe, die ihrem Limit am nächsten ist);
        am Limit „Limit bis …“.
  - [ ] macOS: eigenes Menü ausprobieren (Electron meldet `right-click` auch dort); bis dahin das des
        Systems. Linux bleibt beim Menü des Systems, Electron meldet dort keinen Rechtsklick.

- [ ] **Antigravity CLI, was noch fehlt** (`PROTOCOLS.md`, „Antigravity CLI“):
  - [x] Mehrere Google-Logins: weitere Google-Accounts mit eigenem `--gemini-dir` und
        `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true`, der Token liegt dann im Ordner statt im Schlüsselbund.
        `AGY_ACCOUNT` und `ANTIGRAVITY_CREDENTIAL_SCOPE` gehören zu Sandbox-Konten und Plugins.
  - [x] Anmelden (`agy acp --login`, Code aus dem Browser im Dialog) und Abmelden (ACP `logout`) aus Nexa,
        mit der E-Mail des Kontos aus den Logs von `agy acp`. Noch mit einer echten Anmeldung prüfen.
  - [x] Limits und Kontingente: je Modellgruppe aus `agy -p "/usage"` in Titelleiste, Accounts und
        Verbrauch; ein Turn am Kontingent endet als Limit mit Reset (Texte aus den Strings von agy 1.5.17,
        ein echter Fehler dieser Art noch nicht gesehen).
  - [x] Titel aus `session_info_update` übernehmen.
  - [x] Unterhaltungen von Antigravity CLI lesen: übernehmen (Import, `nx -r <id>`) über `session/list`
        und `session/load`, Abgleich, wenn sie außerhalb von Nexa weiterlaufen (Zeiten der Schritte aus
        `conversations/<id>.db`), und Accountwechsel auf derselben Unterhaltung (Kopie der Datenbank).
  - [x] Abzweigen und Bearbeiten auf derselben Unterhaltung: Nexa kopiert die Datenbank unter neuer ID und
        schneidet sie vor dem Prompt ab (ACP kann weder abzweigen noch kürzen).
  - [x] Berechtigungen eines Projekts unter Einstellungen › CLI-Konfiguration: die Regeln des
        Antigravity-Projekts (`config/projects/default-cli-project.json`), die `/permissions` „Project“
        nennt. Antigravity CLI nimmt dieses Projekt in jedem Ordner, die Regeln gelten also in allen
        Projekten; Nexa sagt das dazu.
  - [x] MCP-Server von Antigravity CLI im „+“-Menü: aus den Dateien des Nutzers und des Ordners, mit
        „Eingerichtet“ oder „Aus“ und einem Schalter, der `disabled` in der Datei des Servers setzt.
  - [x] Ob ein MCP-Server von Antigravity CLI verbunden ist, im „+“-Menü zeigen (laufender Chat: über den
        lokalen Server von `agy acp`, `GetMcpServerStates`), mit „Neu verbinden“ (`RefreshMcpServers`).
  - [ ] Server des Nutzers je Projekt abschalten: geht mit 1.5.17 nicht (weder `.agents/mcp_config.json`
        noch `session/new` noch ein Schalter von `agy acp`; `ToggleMcpServer` schreibt in die Datei des
        Nutzers). Vielleicht über einen eigenen Agenten mit `inheritMcp: false` (`agy acp --agent`), ungeprüft.
  - [x] Die Regeln von „Shared with Antigravity“ (`/permissions`) zeigen und ändern: `config/config.json`,
        `userSettings.globalPermissionGrants`. Noch nicht gesehen, wie `/permissions` selbst sie schreibt.
  - [ ] Unter macOS und Linux prüfen: Installation (`~/.local/bin` laut `install.sh`), Schlüsselbund
        (`security` bzw. Secret Service über `gdbus`, nach den Konventionen von go-keyring geschrieben) und
        Pfade sind umgesetzt, aber ohne Mac oder Linux nicht ausprobiert.
- [ ] Weitere CLIs über das Provider-System.
- [ ] **Umgebungen: Chats in WSL und über SSH**, für alle CLIs. Die CLI läuft in der Distro bzw. auf dem
      Host und arbeitet auf dessen Dateien, Nexa bekommt nur ihren JSON-Strom. Das geht für alle drei, weil
      sie über stdin/stdout sprechen und alle über `jsonl-process.ts` starten: `wsl.exe -d <Distro> --cd
      <Pfad> --exec claude …` bzw. `ssh <Host> 'cd <Pfad> && exec claude …'`, Freigaben
      (`--permission-prompt-tool stdio`) laufen mit.
      Vorbild Claude Desktop (6.28899, im Code nachgesehen): eine Verbindung mit `exec()` und einer
      SFTP-artigen Datei-API, darunter WSL (`wsl.exe -d <Distro> --exec <Shell> -c …` mit `WSL_UTF8=1`,
      Dateien über `\\wsl$\…`, `rg` und `git` in der Distro) oder SSH (eingebaute Bibliothek oder OpenSSH
      mit eigenen Helfern `claude-ssh-askpass/-broker/-proxy.exe` für Passwort, 2FA und Kanäle). Beim
      Verbinden prüft sie OS und Shell, legt einen eigenen Server nach `~/.claude/remote/srv` und die CLI
      nach `~/.claude/remote/`; der Server startet die CLI, spricht JSON-RPC über den Kanal und hält
      Sitzungen über Verbindungsabbrüche. Ordnerauswahl auf dem Host im eigenen Dialog.
      Plan: zuerst WSL (`\\wsl$\…` ist für Windows ein normaler Pfad, nur Git und Shell über `wsl.exe`),
      dann SSH mit `ssh2` (exec, SFTP und Tunnel ohne eigene Hilfsprogramme; `~/.ssh/config` und den
      Agent liest Nexa dann selbst). Abbrüche erst über Neuverbinden und Resume der CLI auffangen (nur der
      laufende Turn geht verloren), ein eigener Server auf dem Host erst, wenn Turns sie überleben sollen.
  - [x] WSL (ARCHITECTURE.md, „WSL“): Umgebung auf der Startseite wählen („Dieser Computer“ oder eine
        Distribution), Ordnerauswahl im Home-Ordner der Distribution, Projekte unter `\\wsl.localhost\<Distro>\…`.
        Die CLI startet mit `wsl.exe --exec` in der Distribution (gefunden über den PATH der Login-Shell),
        Pfade gehen hin und zurück, der Nexa-MCP-Server kommt über eine stdio-Brücke (Nexa.exe als Node per
        Interop, geht auch mit NAT). `!`-Shell und Terminal laufen in der Distribution, Dateibaum, Git und
        Checkpoints über den UNC-Pfad, Worktrees mit dem git der Distribution. Claude Code teilt den
        Account-Ordner mit Windows.
  - [ ] WSL: Codex und Antigravity CLI mit einem Account von Nexa. Sie laufen dort mit dem Login der
        Distribution, weil ihre SQLite-Dateien keinen Ordner vertragen, den zwei Systeme über 9P teilen.
        Dazu ihre Limits und ihren Verlauf (Übernahme, Abgleich) aus der Distribution lesen; Antigravitys
        lokaler Server ist dort nicht erreichbar.
  - [ ] WSL: Dateibaum, Suche und Git in großen Repositorys mit `rg` und git in der Distribution statt
        über 9P, Änderungen über inotify statt alle 3 s nachzufragen.
  - [ ] Transport-Schicht (`exec`, Dateien lesen, schreiben, listen) für lokal und SSH. Darüber
        `JsonlProcess`, Dateibaum, Git, Checkpoints und Zurückspulen, Worktrees, `@`-Suche, `!`-Shell, Terminal.
  - [ ] SSH-Hosts anlegen und bearbeiten (Name, Host, Ordner) und auf der Startseite wählen, mit
        Ordnerauswahl auf dem Host.
  - [ ] CLI auf dem Host finden (`command -v`, für WSL umgesetzt) oder dort installieren.
  - [ ] Accounts: auf dem Host anmelden oder Zugangsdaten mitgeben (Token, `auth.json`); Sicherheit klären.
  - [ ] Nexa-MCP-Server (`127.0.0.1:<Port>`) über SSH mit Rückwärts-Tunnel (`-R`); WSL hat die Brücke.
  - [ ] Verlauf vom Host lesen (Transkripte von Claude, Sessions von Codex, Gespräche von Antigravity)
        und Bilder aus Prompts hinbringen (hochladen oder inline).
  - [ ] Lokaler Server von Antigravity (Zustand der MCP-Server) ist remote nicht erreichbar: bleibt beim
        Rückfall auf die Dateien.
- [x] Verbrauchs-Dashboard (Seite „Verbrauch“ in der Sidebar): Kacheln frei hinzufügen, verschieben,
      in der Größe ändern und als Ansichten speichern; Zeiträume frei wählen und vergleichen, Filter nach
      Anbieter, Account, Modell, Projekt und Chat, Werte absolut oder als Anteile. Kennzahlen zu Zeit,
      Tokens (mit Cache), Aktivität, Kontext, Effizienz und Kosten; „Woher die Tokens kommen“ bis zum
      einzelnen Aufruf, der Kontext eines Chats nach Quelle, gemessene und geschätzte Werte gekennzeichnet.
- [x] Adaptive Limitprognose: gewichtet aus 1, 5, 15 und 60 Minuten, 24 Stunden und dem Fenster, passt
      die Gewichte an Anstieg, Spitzen, Pausen und parallele Chats an, Wochenfenster nach den üblichen
      Arbeitszeiten; Bereich, Zuverlässigkeit, drei Szenarien (aktuelles, adaptives, historisches Tempo),
      Rückschau auf frühere Fenster, aus der die Gewichte lernen; feinere Messpunkte der letzten Stunden.
- [x] Änderungen je Prompt und Zurückspulen mit Vorschau, für jede CLI: Nexa hält die Ordner des Chats
      vor jedem Prompt und am Ende seines Turns selbst fest (Schatten-Repository je Ordner, das Projekt
      bleibt unberührt), denn Claude Code sichert in `-p` nichts, Codex' `thread/revert` lässt die Dateien
      und ACP kennt es nicht. Zahlen unter dem Turn, Dialog „Änderungen je Prompt“ mit Diffs (auch `/rewind`),
      Zurückspulen von einem Prompt aus mit Vorschau, Hinweis an die CLI und Zurücknehmen; Einstellung
      „Checkpoints der Dateien“.
- [x] „Von Chats geändert“ im Kontextmenü des Dateibaums (`FileSessionsMenu.vue` im Claude Manager), auch
      für Chats eines anderen Geräts.
- [x] Schlagwörter für Chats mit Filter (`session-marks.ts` im Claude Manager): Dialog „Schlagwörter …“ im
      Kontextmenü und in der Schnellsuche, Filter neben „Alle“/„Aktiv“ in der Seitenleiste, die
      Schnellsuche findet Chats auch über sie.
- [ ] **Temporäre Chats**: Schalter „Temporär“ im Dock beim neuen Chat. Der Chat verschwindet, sobald man
      ihn schließt (anderer Chat, Tab oder Fenster zu, auch beim Beenden von Nexa), mit den 8 s zum
      Zurückholen. Gelöscht wird über den Weg, den „Löschen“ schon nimmt (Transkript, Subagents,
      Checkpoints, Worktree), aber ohne Kopie im Papierkorb. Eigenes Symbol in der Seitenleiste, nicht in
      Sitzungssuche, Posteingang und Fernzugriff; „Behalten“ im Menü „…“ macht ihn zum normalen Chat.
      Die CLI speichert normal: `--no-session-persistence` (Claude) bzw. `ephemeral: true` (Codex) brächen
      `--resume` nach Neustart oder Accountwechsel, Abzweigen und Zurückspulen, Antigravity kennt so
      etwas nicht. Im Dock dazuschreiben, dass nur der Verlauf geht: geänderte Dateien und Einträge im
      Memory der CLI bleiben. Offen: was passiert, wenn man ihn verlässt, während er noch arbeitet.
- [ ] **Mit dem Agenten sprechen**, über das Diktat hinaus (Spracheingabe in `ARCHITECTURE.md`).
  - [ ] Live-Gespräch mit Codex über den App-Server (`PROTOCOLS.md`, Codex, „Sprache“):
        `thread/realtime/start` mit WebRTC aus dem Renderer (Electron bringt es mit, `codex-voice-host` der
        TUI braucht Nexa nicht), Transkripte und Handoffs an Codex im Chat. Vorher mit einem Plus- oder
        Pro-Account prüfen, ob es geht (Free-Plan: 404) und welche `version` es braucht; experimentell,
        also bei jedem Update von Codex nachsehen.
  - [ ] Freihändig für alle CLIs: Diktat, Senden nach der Pause (`voiceAutoStop`, `voiceAutoSend` gibt
        es schon), Antwort vorlesen (`speechSynthesis` mit den Stimmen von Windows, nur Text, keine Code-
        Blöcke und Werkzeuge), danach wieder zuhören; Reinreden hält das Vorlesen an. Schalter im Dock und
        eine Anzeige, ob Nexa zuhört, wartet oder spricht. Offen: bessere Stimmen (kosten einen API-Key).
  - [ ] Live-Gespräch mit Antigravity, sobald ACP Sprache kennt. `/voice live` und `duplex` gibt es nur in
        der TUI (`PROTOCOLS.md`, Antigravity, „Sprache“); Googles internes Protokoll nachzubauen lohnt bei
        fast täglichen Updates nicht. Bei neuen Versionen auf `promptCapabilities.audio` oder Methoden für
        Sprache in `initialize` achten.
- [x] MCP Apps: Oberflächen von MCP-Werkzeugen (`ui://`-Ressourcen) im Chat zeigen (Claude
      `mcp_read_resource`/`mcp_call`, Codex `mcpServer/resource/read`/`mcpServer/tool/call`), in einem
      Frame mit eigener Adresse und CSP; Vollbild und Bild-im-Bild (`ui/request-display-mode`),
      `ui/update-model-context` (geht mit dem nächsten Prompt an die CLI). Offen: mit einem echten Server
      und einem echten Turn prüfen, auch Vollbild und Bild-im-Bild.
- [ ] Remote Control wie in Claude Desktop (Claude Code `remote-control`, Codex `remoteControl/*`).
  - [ ] Eigene Fernsteuerung über einen selbst gehosteten `nexa-server`, mit PWA fürs Handy und
        Settings-Sync. Konzept in `NEXA-SERVER.md`.
    - [x] Phase 1: Server (Repo `nexa-server`) und Kopplung in der App (Einstellungen › Geräte):
          Einladung, Kopplungscode, Geräteliste, Umbenennen, Entfernen mit Schlüsselwechsel, Abmelden.
          Mit zwei Rechnern gegen einen echten Server mit HTTPS/WSS geprüft. Ungeprüft: hinter einem Proxy
          des Systems.
    - [x] Phase 2: Remote Control von Desktop zu Desktop.
      - [x] Chats eines anderen Geräts lesen und live mitverfolgen, Prompts senden, abbrechen, Rückfragen
            und Freigaben beantworten; je Gerät eine Stufe (Einstellungen › Geräte › Fernsteuerung, aus bis
            eingeschaltet, Vorgabe „Nur mitlesen“), „Trennen“ auf dem gesteuerten Gerät.
      - [x] Andere Geräte in der Seitenleiste wie dieses: ihre Projekte und Chats mit Anheften, Umbenennen,
            Verschieben und Ordnen, ihr Chat im selben Fenster mit dem ganzen Dock (CLI, Modell, Konto,
            Effort, Modus aus dem, was dort da ist), Bearbeiten von Prompts, Bilder im Prompt, neuer Chat
            in einem ihrer Projekte. Die Fenster-API geht als `invoke` über den Server, zu große Nachrichten
            in Teilen (`rc.part`). Gegen den Test-Server geprüft, ungeprüft mit zwei Rechnern.
      - [x] Abgleich fein einstellbar (Einstellungen › Geräte, in Gruppen): Auf- und Zuklappen, Reihenfolge,
            Anheften, Archiv, Namen, Vorgaben der Startseite und Anzeige im Chat gemeinsam oder je Gerät.
      - [x] „Angeheftet“ oben mit den angehefteten Chats aller Geräte in einer Liste (andere Geräte mit
            Bildschirm-Symbol), per Drag & Drop sortierbar; neu Angeheftetes kommt oben dazu. Die
            Reihenfolge bleibt auf diesem Gerät (`nexa.pinnedOrder`).
      - [x] Andere Geräte auf diesem ausblenden (Kontextmenü in der Seitenleiste, Schalter neben „…“ unter
            Einstellungen › Geräte): nicht in der Seitenleiste, nicht unter „Angeheftet“, nicht geladen.
      - [x] Bilder im Verlauf eines Chats vom anderen Gerät zeigen: main holt sie dort (`sessions:image`, nur
            Bilder aus Prompts des Chats).
      - [x] Schnellsuche (Strg+Umschalt+A) und Tastenkürzel über die Chats der anderen Geräte: Titel, Inhalt
            (online), Projekte für neue Chats, Strg+Tab, Strg+1–9 und Strg+Umschalt+T.
      - [x] Dateibaum, Änderungen und MCP Apps eines Chats auf einem anderen Gerät: Lesen ab „Nur mitlesen“,
            Schreiben (Anlegen, Umbenennen, Papierkorb, Vormerken, Verwerfen) und Werkzeuge der Seiten nur mit
            „Alles“; der Host lässt nur Pfade in den Ordnern seiner Chats zu.
      - [x] Nachrichten zwischen Chats über Geräte hinweg: `chat_list`, `chat_read`, `chat_send`,
            `chat_new` und `sessions_search` im Nexa-MCP-Server finden auch die Chats der gekoppelten Geräte
            (mit dem Gerät im Namen, etwa „Laptop › Server-Umbau“) und schicken ihnen Nachrichten,
            Ende-zu-Ende verschlüsselt über den Server. Nur an bestätigte Geräte. Ob eine Nachricht ankommt,
            entscheidet das empfangende Gerät nach seiner Einstellung „Nachrichten zwischen Chats“ und der
            Stufe, die es dem Absender gibt. Die Grenze von zehn Nachrichten ohne den Nutzer gilt auch über
            Geräte hinweg. Ist das Gerät nicht verbunden, sagt das Werkzeug es dem Agent.
      - [x] Stabile Verbindung: Herzschlag gegen stumm tote Sockets (Ruhezustand, gesperrtes Handy,
            Netzwechsel), Prüfung gleich nach dem Aufwachen, nach jeder neuen Verbindung neu gelesen statt mit
            Lücke weiter; geänderte Stufen kommen sofort beim anderen Gerät an (`rc.info`), ohne Neuladen.
            App-Seite fertig, die PWA übernimmt sie über ihre Kopien (Chat „Nexa-Server“).
    - [ ] Phase 3: PWA als Steuerung, mit Web Push und QR-Code zum Koppeln (`NEXA-SERVER.md`, „PWA“).
      - [x] PWA im Repo `nexa-server`, unter `/app`, schaltbar mit `NEXA_PWA`: Koppeln, Inbox mit direkt
            beantwortbaren Rückfragen, Chats, Prompts.
      - [x] App als Host: Geräte mit der Rolle `controller` nicht als Rechner, Lesestand je Chat auf dem
            Host (`sessions:seen`, „ungelesen“ auf allen Geräten gleich), Stand für die Inbox in einer
            Antwort (`sessions:inbox`).
      - [x] QR-Code zum Koppeln unter „Gerät hinzufügen“, wenn der Server die PWA ausliefert.
      - [x] Posteingang auch in der App, unter „Neuer Chat“: dieselben Abschnitte wie die Inbox der PWA,
            für dieses und die anderen Geräte, Rückfragen direkt beantwortbar.
      - [ ] Dem Browser eines Chats zusehen: Seite live, was der Agent gerade tut, Adresse
            (`PROTOCOLS.md`, „Remote Control“ › „Browser“).
        - [x] App als Host: Tabs, wer sie steuert, Protokoll, Bilder auf Abruf (eins nach dem anderen, nicht
              während der Nutzer den Browser übernommen hat).
        - [ ] PWA (Repo `nexa-server`): Browser-Karte mit Livebild im Chat.
        - [x] App als Steuerung: dieselbe Karte für Chats anderer Rechner.
      - [ ] Web Push für Rückfragen, Freigaben, fertige Antworten und Limits.
        - [x] App: dieselben Benachrichtigungen wie auf dem Desktop, je Handy versiegelt, Einstellung
              „Aufs Handy“ (aus, wenn du weg bist, immer).
        - [ ] Server und PWA (Repo `nexa-server`): VAPID, Anmeldung des Handys, `push`, Service Worker.
        - [ ] Mit einem echten Handy prüfen (iOS nur vom Home-Bildschirm).
    - [ ] Phase 4: Settings-Sync, mit Wiederherstellungscode.
