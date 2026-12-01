import { describe, expect, it } from 'vitest'
import { chatRefAt, chatRefText, findChatRefs, nameKey } from './chat-refs'

const chats = new Map([
  ['nexa-server', 'c1'],
  ['code review', 'c2'],
  ['offnen', 'c3'],
])
const resolve = (name: string) => chats.get(nameKey(name)) ?? null

describe('chatRefText', () => {
  it('quotes a title with spaces only', () => {
    expect(chatRefText('Nexa-Server')).toBe('#Nexa-Server')
    expect(chatRefText('Code  Review ')).toBe('#"Code Review"')
    expect(chatRefText('Sag "Hallo"')).toBe('#"Sag Hallo"')
  })
})

describe('chatRefAt', () => {
  it('reads a name with and without quotes', () => {
    expect(chatRefAt('#Nexa-Server bitte', 0, resolve)).toEqual({ end: 12, target: 'c1' })
    expect(chatRefAt('frag #"Code Review" mal', 5, resolve)).toEqual({ end: 19, target: 'c2' })
  })

  it('folds case and accents, as chat_send does', () => {
    expect(chatRefAt('#nexa-SERVER', 0, resolve)?.target).toBe('c1')
    expect(chatRefAt('#Öffnen', 0, resolve)?.target).toBe('c3')
  })

  it('leaves punctuation after the name out', () => {
    expect(chatRefAt('#Nexa-Server, bitte', 0, resolve)).toEqual({ end: 12, target: 'c1' })
    expect(chatRefAt('an #Nexa-Server.', 3, resolve)).toEqual({ end: 15, target: 'c1' })
  })

  it('takes only a # after a space or at the start, naming a chat there is', () => {
    expect(chatRefAt('a#Nexa-Server', 1, resolve)).toBeNull()
    expect(chatRefAt('#Unbekannt', 0, resolve)).toBeNull()
    expect(chatRefAt('# Überschrift', 0, resolve)).toBeNull()
    expect(chatRefAt('#"Code Review', 0, resolve)).toBeNull()
  })
})

describe('findChatRefs', () => {
  it('finds every known reference in order', () => {
    const text = 'Frag #Nexa-Server und #"Code Review", nicht #42.\n#öffnen'
    expect(findChatRefs(text, resolve)).toEqual([
      { start: 5, end: 17, target: 'c1' },
      { start: 22, end: 36, target: 'c2' },
      { start: 49, end: 56, target: 'c3' },
    ])
  })
})
