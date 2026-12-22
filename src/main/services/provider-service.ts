import { canLogin, type Account, type AccountLoginState, type LoginRenewResult } from '@shared/accounts'
import { PROVIDER_IDS, type ChatItem, type ProviderId } from '@shared/chat'
import type { McpAppToolResult, McpToolUi } from '@shared/mcp-apps'
import { PROVIDERS } from '@shared/providers'
import type {
  AppSettings,
  CommandOption,
  McpAuthStart,
  ModelDefaults,
  ModelOption,
  PluginInfo,
  ProviderStatus,
  ProviderUsage,
  UsageWindow,
} from '@shared/types'
import { AccountLogins } from '../accounts/account-login'
import type { AccountService } from '../accounts/account-service'
import { refreshAntigravityKeyring } from '../accounts/antigravity-account'
import { LoginRenewal } from '../accounts/login-renewal'
import { TypedEmitter } from '../lib/typed-emitter'
import { ClaudeProvider } from '../providers/claude/claude-provider'
import { CodexProvider } from '../providers/codex/codex-provider'
import { AntigravityProvider } from '../providers/antigravity/antigravity-provider'
import type { AccountContext, AgentProvider, CliSessionInfo, McpServerState, RunUsage } from '../providers/provider'
import { mergeUsage } from './usage-merge'
import { UsageSamples, type WindowHistory } from './usage-samples'

const USAGE_POLL_MS = 5 * 60_000

interface Events extends Record<string, unknown[]> {
  status: [ProviderStatus[]]
  usage: [ProviderUsage[]]
  login: [AccountLoginState]
}

/**
 * The agent CLIs Nexa knows: which are installed and logged in (checked at the start), their models,
 * the browser logins of their accounts and the usage of every account's plan limits.
 */
export class ProviderService extends TypedEmitter<Events> {
  readonly claude: ClaudeProvider
  readonly codex: CodexProvider
  readonly antigravity: AntigravityProvider
  private readonly providers: Record<ProviderId, AgentProvider>
  private readonly logins = new AccountLogins()
  private readonly renewal: LoginRenewal
  private statuses = new Map<ProviderId, ProviderStatus>()
  /** By account id. */
  private readonly usages = new Map<string, ProviderUsage>()
  private pollTimer: NodeJS.Timeout | null = null
  private detecting: Promise<ProviderStatus[]> | null = null

  constructor(
    private readonly settings: () => AppSettings,
    private readonly accounts: AccountService,
    /** The readings of the limit windows, for their forecast (none kept in tests). */
    private readonly samples = new UsageSamples(null),
  ) {
    super()
    this.claude = new ClaudeProvider(() => settings().claude)
    this.codex = new CodexProvider(() => settings().codex)
    this.codex.onUsage = (accountId, usage) => this.setUsage(accountId, usage)
    this.antigravity = new AntigravityProvider(() => settings().antigravity)
    this.providers = { claude: this.claude, codex: this.codex, antigravity: this.antigravity }
    this.renewal = new LoginRenewal({ accounts, enabled: () => settings().chat.keepLoginsFresh })
    this.logins.on('state', (state) => this.onLogin(state))
    let known = new Set(accounts.list().map((a) => a.id))
    accounts.on('changed', (list) => {
      // What belonged to a removed account goes: its limits, its Codex server, a login that runs.
      const ids = new Set(list.map((a) => a.id))
      for (const id of known) {
        if (ids.has(id)) continue
        this.logins.cancel(id)
        for (const provider of Object.values(this.providers)) void provider.forget(id)
        this.samples.forget(id)
        if (this.usages.delete(id)) this.emit('usage', this.usage())
      }
      known = ids
    })
  }

  get(id: ProviderId): AgentProvider {
    return this.providers[id]
  }

  /** The account new chats of a CLI start with. */
  defaultAccount(id: ProviderId): string {
    return this.accounts.resolve(id, this.settings().defaults.accounts[id])
  }

  private context(accountId: string): AccountContext {
    return { ...this.accounts.env(accountId), accessToken: this.accounts.login(accountId).accessToken }
  }

  list(): ProviderStatus[] {
    return PROVIDER_IDS.map(
      (id) => this.statuses.get(id) ?? { id, name: PROVIDERS[id].name, installed: false, loggedIn: null, checkedAt: 0 },
    )
  }

  /** Looks for every CLI again: installed, version, login of the default account. */
  detect(): Promise<ProviderStatus[]> {
    this.detecting ??= Promise.all(
      PROVIDER_IDS.map(async (id) => {
        try {
          const status = await this.providers[id].detect(this.context(this.defaultAccount(id)))
          this.statuses.set(id, status)
        } catch (error) {
          this.statuses.set(id, {
            id,
            name: PROVIDERS[id].name,
            installed: false,
            loggedIn: null,
            error: error instanceof Error ? error.message : String(error),
            checkedAt: Date.now(),
          })
        }
        this.emit('status', this.list())
      }),
    )
      .then(() => this.list())
      .finally(() => (this.detecting = null))
    return this.detecting
  }

  isReady(id: ProviderId): boolean {
    const status = this.statuses.get(id)
    return !!status?.installed
  }

  models(id: ProviderId, fresh = false): Promise<ModelOption[]> {
    return this.providers[id].models(this.context(this.defaultAccount(id)), fresh)
  }

  /** An account of the CLI, or its default account when none (or an unknown one) is named. */
  private accountOf(id: ProviderId, account: string | undefined): string {
    return this.accounts.resolve(id, account, this.defaultAccount(id))
  }

  modelDefaults(id: ProviderId, account: string | undefined, model: string): Promise<ModelDefaults> {
    return this.providers[id].modelDefaults(this.context(this.accountOf(id, account)), model)
  }

  commands(id: ProviderId, account: string | undefined, cwd: string): Promise<CommandOption[]> {
    return this.providers[id].commands(this.context(this.accountOf(id, account)), cwd)
  }

  /** The MCP servers the CLI starts in a folder with this account (`accountId` resolved already). */
  mcpServers(id: ProviderId, accountId: string, cwd: string): Promise<McpServerState[]> {
    return this.providers[id].mcpServers(this.context(accountId), cwd)
  }

  /** Whether the CLI keeps the switches of its MCP servers itself (see `AgentProvider.setMcpEnabled`). */
  switchesMcpItself(id: ProviderId): boolean {
    return !!this.providers[id].setMcpEnabled
  }

  /** Switches an MCP server in the CLI's own file; only for CLIs that keep the switch (`switchesMcpItself`). */
  async setMcpEnabled(id: ProviderId, accountId: string, cwd: string, name: string, enabled: boolean): Promise<void> {
    const provider = this.providers[id]
    if (!provider.setMcpEnabled) throw new Error('Diese CLI schaltet ihre MCP-Server nicht selbst.')
    await provider.setMcpEnabled(this.context(accountId), cwd, name, enabled)
  }

  reconnectMcp(id: ProviderId, accountId: string, cwd: string, name: string): Promise<void> {
    return this.providers[id].reconnectMcp(this.context(accountId), cwd, name)
  }

  authenticateMcp(id: ProviderId, accountId: string, cwd: string, name: string): Promise<McpAuthStart | null> {
    return this.providers[id].authenticateMcp(this.context(accountId), cwd, name)
  }

  /** A resource of an MCP server (MCP Apps) without a chat running, for CLIs that can read one so. */
  async readMcpResource(id: ProviderId, accountId: string, cwd: string, server: string, uri: string): Promise<unknown> {
    const provider = this.providers[id]
    if (!provider.readMcpResource) throw new Error(`${PROVIDERS[id].name} zeigt keine Oberflächen von MCP-Werkzeugen.`)
    return provider.readMcpResource(this.context(accountId), cwd, server, uri)
  }

  async callMcpTool(id: ProviderId, accountId: string, cwd: string, server: string, tool: string, args: Record<string, unknown>): Promise<McpAppToolResult> {
    const provider = this.providers[id]
    if (!provider.callMcpTool) throw new Error(`${PROVIDERS[id].name} ruft Werkzeuge erst wieder auf, wenn der Chat läuft. Schick eine Nachricht, dann geht es.`)
    return provider.callMcpTool(this.context(accountId), cwd, server, tool, args)
  }

  async mcpToolUi(id: ProviderId, accountId: string, cwd: string, server: string, tool: string): Promise<McpToolUi | null> {
    const provider = this.providers[id]
    return provider.mcpToolUi ? provider.mcpToolUi(this.context(accountId), cwd, server, tool) : null
  }

  /** The plugins the CLI has installed for a folder with this account (`accountId` resolved already). */
  plugins(id: ProviderId, accountId: string, cwd: string): Promise<PluginInfo[]> {
    return this.providers[id].plugins(this.context(accountId), cwd)
  }

  setPluginEnabled(id: ProviderId, accountId: string, cwd: string, pluginId: string, enabled: boolean): Promise<void> {
    return this.providers[id].setPluginEnabled(this.context(accountId), cwd, pluginId, enabled)
  }

  /** The CLI's conversations saved with an account, where its server lists them; null where it doesn't. */
  async sessions(id: ProviderId, accountId: string): Promise<CliSessionInfo[] | null> {
    const provider = this.providers[id]
    return provider.sessions ? provider.sessions(this.context(accountId)) : null
  }

  /** The chat of a conversation saved with an account, where the CLI's server gives it; null where it doesn't. */
  async history(id: ProviderId, accountId: string, sessionId: string, since?: number): Promise<ChatItem[] | null> {
    const provider = this.providers[id]
    return provider.history ? provider.history(this.context(accountId), sessionId, since) : null
  }

  /** Where else a conversation is open now, where the CLI can tell (see `AgentProvider.openElsewhere`). */
  async openElsewhere(id: ProviderId, accountId: string, sessionId: string, configDir: string): Promise<string | null> {
    const provider = this.providers[id]
    return provider.openElsewhere ? provider.openElsewhere(this.context(accountId), sessionId, configDir) : null
  }

  usage(): ProviderUsage[] {
    return [...this.usages.values()]
  }

  /** A limit window's readings and the curves of its forecast (the usage page's chart); null for one not known. */
  windowHistory(accountId: string, windowKey: string): (WindowHistory & { window: UsageWindow }) | null {
    const window = this.usages.get(accountId)?.windows.find((w) => w.key === windowKey)
    return window ? { window, ...this.samples.history(accountId, window) } : null
  }

  /** Tells the forecasts how many of Nexa's chats work with an account right now. */
  countActiveChats(count: (accountId: string) => number): void {
    this.samples.activeChats = count
  }

  /**
   * New limits of an account, with the forecast of each window from its readings. A failed reading
   * keeps the windows known before, with its reason; one from another source is laid over the known
   * ones (`mergeUsage`).
   */
  setUsage(accountId: string, usage: RunUsage): void {
    const previous = this.usages.get(accountId)
    const failed = !usage.windows.length && !!usage.message
    const merged = failed ? usage : mergeUsage(previous, usage)
    const next: ProviderUsage = failed && previous
      ? { ...previous, message: usage.message }
      : { ...merged, accountId, plan: merged.plan ?? previous?.plan, windows: this.samples.record(accountId, merged.updatedAt, merged.windows) }
    this.usages.set(accountId, next)
    this.emit('usage', this.usage())
  }

  /**
   * Reads the limits of every account that can tell without a session. `wake` (asked for by hand):
   * Codex accounts whose server isn't running are asked too.
   */
  async refreshUsage(wake = false): Promise<ProviderUsage[]> {
    await Promise.all(this.accounts.list().map((account) => this.readUsage(account, wake)))
    return this.usage()
  }

  /**
   * Reads the limits of one account now, waking a Codex server that isn't running (a scheduled task's
   * check of its limits: its run would start the server anyway).
   */
  async refreshAccountUsage(accountId: string): Promise<void> {
    const account = this.accounts.list().find((a) => a.id === accountId)
    if (account) await this.readUsage(account, true)
  }

  private async readUsage(account: Account, wake: boolean): Promise<void> {
    // A CLI switched off isn't asked: its limits don't concern the user, and the asking costs.
    if (!this.isReady(account.provider) || !this.settings()[account.provider].enabled || account.authState === 'missing') return
    try {
      // A resting Claude account's expired token first: its limits are asked for with the new one.
      await this.renewal.renewExpired(account)
      const usage = await this.providers[account.provider].usage(this.context(account.id), wake)
      if (usage) this.setUsage(account.id, usage)
    } catch (error) {
      console.warn('[usage] reading failed', error)
    }
  }

  startPolling(): void {
    if (this.pollTimer) return
    this.pollTimer = setInterval(() => void this.refreshUsage(), USAGE_POLL_MS)
  }

  // Logins -------------------------------------------------------------------------------------

  loginStates(): AccountLoginState[] {
    return this.logins.list()
  }

  /** Starts the browser login of an account; the CLI opens the browser, the window follows the state. */
  login(accountId: string): AccountLoginState {
    const account = this.accounts.get(accountId)
    if (!canLogin(account.kind)) throw new Error('Dieser Account meldet sich mit Token oder API-Key an, nicht im Browser.')
    const env = this.accounts.env(accountId)
    const command = this.providers[account.provider].loginCommand(env)
    if (!command) {
      const meta = PROVIDERS[account.provider]
      throw new Error(`${meta.name} meldet sich nur im Terminal an: Starte dort „${meta.loginCommand}“ und melde dich an, dann „Erneut prüfen“.`)
    }
    return this.logins.start(account.provider, command, env)
  }

  /** Signs a browser login out, where the CLI can (`ProviderMeta.signOut`); its chats need a new login then. */
  async logout(accountId: string): Promise<void> {
    const account = this.accounts.get(accountId)
    const provider = this.providers[account.provider]
    if (!canLogin(account.kind) || !provider.logout) throw new Error(`${PROVIDERS[account.provider].name} meldet Accounts nicht über Nexa ab.`)
    this.logins.cancel(accountId)
    await provider.logout(this.accounts.env(accountId))
    if (this.usages.delete(accountId)) this.emit('usage', this.usage())
    this.accounts.refresh()
    if (this.defaultAccount(account.provider) === accountId) await this.detect()
  }

  loginCode(accountId: string, code: string): void {
    this.logins.sendCode(accountId, code)
  }

  cancelLogin(accountId: string): void {
    this.logins.cancel(accountId)
  }

  /** „Jetzt erneuern“ for a Claude browser login; with the new token its limits are read right away. */
  async renewLogin(accountId: string): Promise<LoginRenewResult> {
    const result = await this.renewal.renewNow(accountId)
    if (result === 'renewed') {
      void (async () => {
        const usage = await this.claude.usage(this.context(accountId))
        if (usage) this.setUsage(accountId, usage)
      })().catch(() => undefined)
    }
    return result
  }

  private onLogin(state: AccountLoginState): void {
    this.emit('login', state)
    if (state.status !== 'success') return
    // The CLI wrote the new login; everything that knew the old one looks again.
    const account = this.accounts.has(state.accountId) ? this.accounts.get(state.accountId) : null
    this.accounts.refresh()
    if (!account) return
    void (async () => {
      if (account.provider === 'codex') await this.codex.relogged(account.id)
      // A login into the keyring shows only once Nexa looks there again.
      if (account.provider === 'antigravity') {
        await refreshAntigravityKeyring()
        this.accounts.refresh()
      }
      if (this.defaultAccount(account.provider) === account.id) await this.detect()
      const usage = await this.providers[account.provider].usage(this.context(account.id), true).catch(() => null)
      if (usage) this.setUsage(account.id, usage)
    })()
  }

  async dispose(): Promise<void> {
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.logins.dispose()
    await this.samples.flush()
    await Promise.all(Object.values(this.providers).map((p) => p.dispose().catch(() => undefined)))
  }
}
