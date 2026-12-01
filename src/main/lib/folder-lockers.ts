import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * Who holds a folder open on Windows, so that it can't move (EBUSY, EPERM): every process that has the
 * folder, a folder in it or a file in it open. A process's working directory is such an open handle, so
 * a shell `cd`'d into the folder shows as well as an editor with a file open. Asked per file with
 * `NtQueryInformationFile(FileProcessIdsUsingFileInformation)`, folders first, up to `max` entries:
 * a deep `node_modules` would take long, and what holds a folder mostly holds it near the top.
 */

export interface FolderLocker {
  pid: number
  /** The image without `.exe`, as Get-Process names it; null when it ended meanwhile. */
  name: string | null
  /** The first file or folder it was found to hold. */
  path: string
}

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class NexaFolderLockers {
  [StructLayout(LayoutKind.Sequential)]
  struct IoStatusBlock { public IntPtr Status; public IntPtr Information; }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

  [DllImport("ntdll.dll")]
  static extern int NtQueryInformationFile(SafeFileHandle handle, out IoStatusBlock status, IntPtr info, uint length, int infoClass);

  static List<long> Users(string path) {
    var found = new List<long>();
    using (var handle = CreateFileW(path, 0x80, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
      if (handle.IsInvalid) return found;
      int size = 4096;
      for (int attempt = 0; attempt < 4; attempt++) {
        IntPtr buffer = Marshal.AllocHGlobal(size);
        try {
          IoStatusBlock status;
          int result = NtQueryInformationFile(handle, out status, buffer, (uint)size, 47);
          if (result == unchecked((int)0xC0000004)) { size *= 4; continue; }
          if (result != 0) return found;
          int count = Marshal.ReadInt32(buffer);
          for (int i = 0; i < count; i++) found.Add(Marshal.ReadIntPtr(buffer, IntPtr.Size + i * IntPtr.Size).ToInt64());
          return found;
        } finally { Marshal.FreeHGlobal(buffer); }
      }
    }
    return found;
  }

  public static Dictionary<long, string> Find(string root, int max) {
    var holders = new Dictionary<long, string>();
    var folders = new Queue<string>();
    var files = new List<string>();
    folders.Enqueue(root);
    int seen = 0;
    while (folders.Count > 0 && seen < max) {
      string folder = folders.Dequeue();
      seen++;
      foreach (long pid in Users(folder)) if (!holders.ContainsKey(pid)) holders[pid] = folder;
      try {
        foreach (string dir in Directory.EnumerateDirectories(folder)) {
          if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) == 0) folders.Enqueue(dir);
        }
        foreach (string file in Directory.EnumerateFiles(folder)) files.Add(file);
      } catch (Exception) { }
    }
    foreach (string file in files) {
      if (seen++ >= max) break;
      foreach (long pid in Users(file)) if (!holders.ContainsKey(pid)) holders[pid] = file;
    }
    return holders;
  }
}
'@
$found = [NexaFolderLockers]::Find($env:NEXA_LOCK_FOLDER, [int]$env:NEXA_LOCK_MAX)
$rows = foreach ($entry in $found.GetEnumerator()) {
  if ($entry.Key -eq $PID) { continue }
  $process = Get-Process -Id $entry.Key -ErrorAction SilentlyContinue
  [pscustomobject]@{ pid = [int]$entry.Key; name = if ($process) { $process.ProcessName } else { $null }; path = $entry.Value }
}
ConvertTo-Json -Compress -InputObject @($rows)
`

/** The processes holding `folder` or what is in it; none elsewhere than on Windows. */
export async function findFolderLockers(folder: string, max = 20_000): Promise<FolderLocker[]> {
  if (process.platform !== 'win32') return []
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], {
    env: { ...process.env, NEXA_LOCK_FOLDER: folder, NEXA_LOCK_MAX: String(max) },
    windowsHide: true,
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
  })
  const parsed: unknown = JSON.parse(stdout.trim() || '[]')
  return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const row = raw as Record<string, unknown>
    if (typeof row.pid !== 'number' || typeof row.path !== 'string') return []
    return [{ pid: row.pid, name: typeof row.name === 'string' ? row.name : null, path: row.path }]
  })
}
