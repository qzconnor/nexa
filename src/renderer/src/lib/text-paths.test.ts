import { describe, expect, it } from 'vitest'
import { candidates, classify, expandVariables, findPaths, joinPath, parentsOf, pathKey, type PathContext } from './text-paths'

const win: PathContext = { cwd: 'F:\\Projekte\\nexa', home: 'C:\\Users\\conno', windows: true }
const texts = (sources: Parameters<typeof findPaths>[0], context = win) => findPaths(sources, context).map((p) => p.text)
const absolutes = (sources: Parameters<typeof findPaths>[0], context = win) => findPaths(sources, context).map((p) => p.absolute)

describe('findPaths', () => {
  it('finds Windows paths with either slash', () => {
    expect(texts(['ls -la C:/Users/conno/Documents && type C:\\temp\\log.txt'])).toEqual(['C:/Users/conno/Documents', 'C:\\temp\\log.txt'])
  })

  it('takes a quoted path whole, spaces and all', () => {
    expect(texts(['cat "C:/Program Files/Nexa/log file.txt" | head'])).toEqual(['C:/Program Files/Nexa/log file.txt'])
  })

  it('fills in the variables the command sets itself', () => {
    const command = 'D="C:/Users/conno/Documents/OPS68/20261208_112754_Aenderung"; ls -la "$D"; cat "$D/result.log" ${D}/run.txt'
    expect(texts([command])).toEqual([
      'C:/Users/conno/Documents/OPS68/20261208_112754_Aenderung',
      'C:/Users/conno/Documents/OPS68/20261208_112754_Aenderung/result.log',
      'C:/Users/conno/Documents/OPS68/20261208_112754_Aenderung/run.txt',
    ])
  })

  it('fills in PowerShell variables, whatever their case', () => {
    expect(texts(["$Dir = 'C:\\data\\out'; Get-Content \"$dir\\a.csv\""])).toEqual(['C:\\data\\out', 'C:\\data\\out\\a.csv'])
  })

  it('leaves out paths with variables it does not know', () => {
    expect(texts(['cat "$TEMP/x.log" %APPDATA%\\y.txt $env:USERPROFILE\\z.txt'])).toEqual([])
  })

  it('searches inside a quoted command for quoted paths', () => {
    expect(texts([`powershell -Command "Get-Content 'C:\\a b\\c.txt' -Tail 5"`])).toEqual(['C:\\a b\\c.txt'])
  })

  it('resolves relative files in the chat folder', () => {
    expect(findPaths(['npx vitest run src/lib/x.test.ts ./README.md'], win)).toEqual([
      { text: 'src/lib/x.test.ts', absolute: 'F:\\Projekte\\nexa\\src\\lib\\x.test.ts' },
      { text: './README.md', absolute: 'F:\\Projekte\\nexa\\README.md' },
    ])
  })

  it('resolves relative files where the command went first', () => {
    expect(absolutes(['cd "C:/work/app" && cat src/main.ts'])).toEqual(['C:/work/app', 'C:/work/app/src/main.ts'])
    expect(absolutes(['cd docs; cat ROADMAP.md notes/a.md'])).toEqual(['F:\\Projekte\\nexa\\docs\\notes\\a.md'])
  })

  it('offers the other folders a relative path may be meant in', () => {
    const context = { ...win, bases: ['F:\\Projekte\\nexa\\nexa-app', 'F:\\Projekte\\nexa\\nexa-server'] }
    expect(findPaths(['see docs/PROTOCOLS.md'], context)).toEqual([
      {
        text: 'docs/PROTOCOLS.md',
        absolute: 'F:\\Projekte\\nexa\\docs\\PROTOCOLS.md',
        alternatives: ['F:\\Projekte\\nexa\\nexa-app\\docs\\PROTOCOLS.md', 'F:\\Projekte\\nexa\\nexa-server\\docs\\PROTOCOLS.md'],
      },
    ])
  })

  it('keeps the chat folder as a place to look after a cd', () => {
    expect(findPaths(['cd C:/work && cat src/a.ts'], win)[1]).toEqual({
      text: 'src/a.ts',
      absolute: 'C:/work/src/a.ts',
      alternatives: ['F:\\Projekte\\nexa\\src\\a.ts'],
    })
  })

  it('makes Git Bash and WSL paths Windows ones on Windows', () => {
    expect(absolutes(['cd /f/Projekte/Apps && ls /mnt/c/Users/conno'])).toEqual(['F:/Projekte/Apps', 'C:/Users/conno'])
  })

  it('cannot open Unix paths on Windows it cannot place', () => {
    expect(findPaths(['cat /tmp/claude/out.txt'], win)).toEqual([{ text: '/tmp/claude/out.txt', absolute: null }])
  })

  it('places Unix paths within the WSL distribution a chat works in', () => {
    const wsl = { cwd: '\\\\wsl.localhost\\Ubuntu\\home\\me\\app', windows: true }
    expect(absolutes(['cat /home/me/app/a.ts'], wsl)).toEqual(['\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\a.ts'])
  })

  it('keeps Unix paths on Unix as they are', () => {
    expect(absolutes(['tail -f /var/log/app/today.log src/a.ts'], { cwd: '/home/me/app' })).toEqual([
      '/var/log/app/today.log',
      '/home/me/app/src/a.ts',
    ])
  })

  it('expands the home folder', () => {
    expect(absolutes(['cat ~/.claude/settings.json'])).toEqual(['C:\\Users\\conno\\.claude\\settings.json'])
  })

  it('takes only absolute paths from an output', () => {
    const output = 'total 2\n-rw-r--r-- 1 a b 12 Dec 8 result.log\nWrote C:\\out\\report.pdf\nsrc/a.ts changed'
    expect(texts([{ text: output, absoluteOnly: true }])).toEqual(['C:\\out\\report.pdf'])
  })

  it('is certain of paths written out in full in what the step got, not of guesses or output', () => {
    const found = findPaths(['Read C:\\Temp\\claude\\tasks\\b1.output src/a.ts', { text: 'wrote C:\\out\\x.txt', absoluteOnly: true }], win)
    expect(found.map((p) => [p.text, p.certain ?? false])).toEqual([
      ['C:\\Temp\\claude\\tasks\\b1.output', true],
      ['src/a.ts', false],
      ['C:\\out\\x.txt', false],
    ])
  })

  it('names each path once, the first way it was written', () => {
    expect(texts(['C:/A/b.txt C:\\a\\B.txt C:/a/b.txt/ src/x.ts F:/Projekte/nexa/src/x.ts'])).toEqual(['C:/A/b.txt', 'src/x.ts'])
  })

  it('leaves out what only looks like a path', () => {
    const text =
      'git push origin feat/menu; curl https://example.com/a/b.json; npm i @lucide/vue; ls src/**/*.ts; ' +
      'echo application/json 2>/dev/null; see github.com/user/repo.git; dir /s /b; /help'
    expect(texts([text])).toEqual([])
  })

  it('stops at the most it lists', () => {
    const many = Array.from({ length: 60 }, (_, i) => `C:/f/${i}.txt`).join(' ')
    expect(findPaths([many], win, 5)).toHaveLength(5)
  })
})

describe('classify', () => {
  it('cuts off line numbers, punctuation and markdown around a path', () => {
    expect(classify('**src/main/index.ts:42:7**,', win)?.text).toBe('src/main/index.ts')
    expect(classify('(C:\\a\\b.ts).', win)?.text).toBe('C:\\a\\b.ts')
    expect(classify('docs/ROADMAP.md#L10-L20', win)?.text).toBe('docs/ROADMAP.md')
  })

  it('keeps underscores of a name', () => {
    expect(classify('__tests__/a.test.ts', win)?.text).toBe('__tests__/a.test.ts')
  })

  it('reads file URLs', () => {
    expect(classify('file:///C:/Users/conno/My%20Docs/a.txt', win)?.text).toBe('C:/Users/conno/My Docs/a.txt')
    expect(classify('file:///home/me/a.txt', {})?.absolute).toBe('/home/me/a.txt')
  })

  it('needs a folder for relative paths to be opened', () => {
    expect(classify('src/a.ts', {})).toEqual({ text: 'src/a.ts', absolute: null })
  })
})

describe('expandVariables', () => {
  it('builds a variable on the ones before it', () => {
    const variables = new Map<string, string>()
    expect(expandVariables('A=/srv/app; B="$A/logs"; tail $B/x.log', variables)).toBe('A=/srv/app; B="/srv/app/logs"; tail /srv/app/logs/x.log')
  })

  it('leaves options alone', () => {
    const variables = new Map<string, string>()
    expandVariables('git log --format=%H --since=yesterday', variables)
    expect([...variables.keys()]).toEqual([])
  })
})

describe('candidates', () => {
  it('keeps the order of quoted paths and words', () => {
    expect(candidates('a "C:/x y/z" b')).toEqual(['a', 'C:/x y/z', 'b'])
  })
})

describe('joinPath', () => {
  it('resolves dots in the separator of the base', () => {
    expect(joinPath('C:\\a\\b', '../c/./d.ts')).toBe('C:\\a\\c\\d.ts')
    expect(joinPath('/home/me', '../you/x')).toBe('/home/you/x')
    expect(joinPath('\\\\srv\\share\\dir', 'x.txt')).toBe('\\\\srv\\share\\dir\\x.txt')
  })

  it('never climbs above the root', () => {
    expect(joinPath('C:\\a', '../../../x')).toBe('C:\\x')
    expect(joinPath('/a', '../../x')).toBe('/x')
  })
})

describe('parentsOf', () => {
  it('lists the folders above a path down to its root, the nearest first', () => {
    expect(parentsOf('C:\\Users\\conno\\tasks\\b1.output')).toEqual(['C:\\Users\\conno\\tasks', 'C:\\Users\\conno', 'C:\\Users', 'C:\\'])
    expect(parentsOf('/home/me/a.txt')).toEqual(['/home/me', '/home', '/'])
    expect(parentsOf('C:/a/b/')).toEqual(['C:/a', 'C:/'])
  })

  it('stops at a share and at the most it lists', () => {
    expect(parentsOf('\\\\srv\\share\\a\\b.txt')).toEqual(['\\\\srv\\share\\a', '\\\\srv\\share'])
    expect(parentsOf('C:\\a\\b\\c\\d\\e', 2)).toEqual(['C:\\a\\b\\c\\d', 'C:\\a\\b\\c'])
  })
})

describe('pathKey', () => {
  it('is one for either slash, a trailing slash and, on Windows, case', () => {
    expect(pathKey('C:\\A\\b\\', true)).toBe(pathKey('c:/a/B', true))
    expect(pathKey('/a/B', false)).not.toBe(pathKey('/a/b', false))
  })
})
