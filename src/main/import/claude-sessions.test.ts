import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeTranscriptItems, summarizeClaudeTranscript } from '../providers/claude/claude-transcript'
import { readClaudeChat, readTranscriptSummary } from './claude-sessions'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nexa-claude-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const at = (s: number) => new Date(1_700_000_000_000 + s * 1000).toISOString()
const lines = (...entries: object[]) => entries.map((e) => JSON.stringify(e)).join('\n')
const answer = (id: string, s: number, ...content: object[]) => ({ type: 'assistant', uuid: `u-${id}`, timestamp: at(s), message: { id, model: 'opus', content, usage: { input_tokens: 5, output_tokens: 2 } } })
const call = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input })

describe('readClaudeChat', () => {
  it('reads a transcript and its subagents piece by piece as if whole', async () => {
    const main = lines(
      { type: 'user', uuid: 'p1', timestamp: at(1), cwd: 'C:\\work', message: { role: 'user', content: 'Prüfe das' } },
      { type: 'api-request', body: 'x'.repeat(600_000) },
      answer('m1', 2, call('a1', 'Agent', { description: 'eins', prompt: 'x' }), call('a2', 'Agent', { description: 'zwei', prompt: 'y' })),
      answer('m2', 9, { type: 'text', text: 'Fertig.' }),
      { type: 'system', subtype: 'turn_duration', uuid: 't1', timestamp: at(10), durationMs: 9000 },
    )
    const later = lines(answer('s2', 6, { type: 'text', text: 'später' }))
    const earlier = lines(answer('s1', 3, call('b1', 'Bash', { command: 'dir' })))
    const file = join(dir, 'c1.jsonl')
    const agents = join(dir, 'c1', 'subagents')
    await mkdir(agents, { recursive: true })
    await writeFile(file, main)
    for (const [name, toolUseId, text] of [['agent-1', 'a2', later], ['agent-2', 'a1', earlier], ['agent-3', null, earlier]] as const) {
      await writeFile(join(agents, `${name}.jsonl`), text)
      await writeFile(join(agents, `${name}.meta.json`), JSON.stringify(toolUseId ? { toolUseId } : {}))
    }
    const items = await readClaudeChat(file)
    expect(items).toEqual(claudeTranscriptItems(main, [{ toolUseId: 'a2', text: later }, { toolUseId: 'a1', text: earlier }]))
    expect(items.filter((i) => i.parentId).map((i) => i.parentId)).toEqual(['a1', 'a2'])
    expect(await readTranscriptSummary(file)).toEqual(summarizeClaudeTranscript(main))
  })

  it('has no summary of a transcript that is gone, and says so for its chat', async () => {
    expect(await readTranscriptSummary(join(dir, 'none.jsonl'))).toBeNull()
    await expect(readClaudeChat(join(dir, 'none.jsonl'))).rejects.toThrow()
  })
})
