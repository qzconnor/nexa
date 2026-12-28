import { describe, expect, it } from 'vitest'
import { chatInitials } from './chat-initials'

describe('chatInitials', () => {
  it('takes the first letters of the first two words', () => {
    expect(chatInitials('Sidebar überarbeiten bitte')).toBe('SÜ')
    expect(chatInitials('„fix: Fokus“')).toBe('FF')
  })

  it('takes the start of a single word', () => {
    expect(chatInitials('Test')).toBe('Te')
    expect(chatInitials('7')).toBe('7')
  })

  it('has something for a title without letters', () => {
    expect(chatInitials(' … ')).toBe('…')
    expect(chatInitials('')).toBe('…')
  })
})
