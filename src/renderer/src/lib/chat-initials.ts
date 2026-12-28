/** Up to two signs that tell a chat apart where its title has no room (the narrow sidebar): „Sidebar Optik“ → „SO“. */
export function chatInitials(title: string): string {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? []
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]!) : [...(words[0] ?? '')].slice(0, 2)
  const [first = '', second = ''] = letters
  if (words.length > 1) return `${first}${second}`.toLocaleUpperCase('de')
  return first ? `${first.toLocaleUpperCase('de')}${second}` : '…'
}
