import { ChildProcess, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { KeySoundType } from '../typings'

interface LinuxPlayer {
  bin: string
  args: (filePath: string) => string[]
}

const LINUX_MP3_PLAYERS: LinuxPlayer[] = [
  { bin: 'ffplay', args: (p) => ['-nodisp', '-autoexit', '-loglevel', 'quiet', p] },
  { bin: 'mpv', args: (p) => ['--no-video', '--really-quiet', p] },
  { bin: 'mpg123', args: (p) => ['-q', p] },
  { bin: 'pw-play', args: (p) => [p] },
  { bin: 'paplay', args: (p) => [p] },
  { bin: 'gst-play-1.0', args: (p) => ['--quiet', p] },
]

const LINUX_WAV_PLAYERS: LinuxPlayer[] = [
  { bin: 'pw-play', args: (p) => [p] },
  { bin: 'paplay', args: (p) => [p] },
  { bin: 'aplay', args: (p) => ['-q', p] },
  { bin: 'ffplay', args: (p) => ['-nodisp', '-autoexit', '-loglevel', 'quiet', p] },
  { bin: 'mpv', args: (p) => ['--no-video', '--really-quiet', p] },
]

const MAX_CONCURRENT_KEY_PROCS = 3
const MAX_WIN_WORKER_RESTARTS = 3

/**
 * Isolated cross-platform audio player with ZERO native `.node` binaries.
 * - Windows: 1 persistent hidden PowerShell worker (preloaded SoundPlayer for WAV + MediaPlayer for MP3)
 * - macOS: native `afplay` with voice preemption & key-sound concurrency cap
 * - Linux: pure-Node PATH probe for system audio players with silent fallback
 *
 * Audio failures (including async stdin EPIPE) are always isolated and can never crash the Extension Host.
 */
export class AudioPlayer {
  private readonly keySoundPaths: Record<KeySoundType, string>
  private readonly platform: NodeJS.Platform
  private disposed = false

  // macOS / Linux process tracking
  private activeVoiceProc: ChildProcess | null = null
  private activeKeyProcs: Set<ChildProcess> = new Set()

  // Linux lazy-detected players
  private linuxProbed = false
  private linuxMp3Player: LinuxPlayer | null = null
  private linuxWavPlayer: LinuxPlayer | null = null

  // Windows persistent worker
  private winWorker: ChildProcess | null = null
  private winRestarts = 0

  constructor(keySoundPaths: Record<KeySoundType, string>, platform: NodeJS.Platform = process.platform) {
    this.keySoundPaths = keySoundPaths
    this.platform = platform
  }

  public playKey(type: KeySoundType): void {
    if (this.disposed) return
    const filePath = this.keySoundPaths[type]
    if (!filePath) return

    if (this.platform === 'win32') {
      this.sendWinCommand(`KEY ${type}`)
      return
    }
    if (this.platform === 'darwin') {
      this.spawnKeyProcess('afplay', [filePath])
      return
    }
    if (this.platform === 'linux') {
      this.ensureLinuxPlayers()
      if (this.linuxWavPlayer) {
        this.spawnKeyProcess(this.linuxWavPlayer.bin, this.linuxWavPlayer.args(filePath))
      }
    }
  }

  public playVoice(filePath: string): void {
    if (this.disposed || !filePath) return

    if (this.platform === 'win32') {
      // Convert filesystem path to a valid RFC file:// URI so #, ?, % never break [Uri]::new(...)
      const fileUri = pathToFileURL(filePath).href
      const encodedUri = Buffer.from(fileUri, 'utf8').toString('base64')
      this.sendWinCommand(`VOICE ${encodedUri}`)
      return
    }
    if (this.platform === 'darwin') {
      this.spawnVoiceProcess('afplay', [filePath])
      return
    }
    if (this.platform === 'linux') {
      this.ensureLinuxPlayers()
      if (this.linuxMp3Player) {
        this.spawnVoiceProcess(this.linuxMp3Player.bin, this.linuxMp3Player.args(filePath))
      }
    }
  }

  public stopVoice(): void {
    if (this.platform === 'win32') {
      if (this.winWorker && !this.winWorker.killed) {
        this.sendWinCommand('STOP_VOICE')
      }
      return
    }
    if (this.activeVoiceProc) {
      try {
        this.activeVoiceProc.kill()
      } catch {
        // Ignore already-exited process errors
      }
      this.activeVoiceProc = null
    }
  }

  public dispose(): void {
    this.disposed = true
    this.stopVoice()
    for (const proc of this.activeKeyProcs) {
      try {
        proc.kill()
      } catch {
        // Ignore
      }
    }
    this.activeKeyProcs.clear()

    if (this.winWorker) {
      if (this.winWorker.stdin?.writable && !this.winWorker.stdin.destroyed) {
        try {
          this.winWorker.stdin.write('EXIT\n', () => undefined)
        } catch {
          // Ignore
        }
      }
      try {
        this.winWorker.kill()
      } catch {
        // Ignore
      }
      this.winWorker = null
    }
  }

  private spawnVoiceProcess(bin: string, args: string[]): void {
    this.stopVoice()
    try {
      const proc = spawn(bin, args, { stdio: 'ignore', windowsHide: true })
      this.activeVoiceProc = proc
      const cleanup = () => {
        if (this.activeVoiceProc === proc) {
          this.activeVoiceProc = null
        }
      }
      proc.once('exit', cleanup)
      proc.once('error', cleanup)
    } catch {
      // Silently degrade on audio error
    }
  }

  private spawnKeyProcess(bin: string, args: string[]): void {
    if (this.activeKeyProcs.size >= MAX_CONCURRENT_KEY_PROCS) {
      const oldest = this.activeKeyProcs.values().next().value
      if (oldest) {
        this.activeKeyProcs.delete(oldest)
        try {
          oldest.kill()
        } catch {
          // Ignore
        }
      }
    }
    try {
      const proc = spawn(bin, args, { stdio: 'ignore', windowsHide: true })
      this.activeKeyProcs.add(proc)
      const cleanup = () => {
        this.activeKeyProcs.delete(proc)
      }
      proc.once('exit', cleanup)
      proc.once('error', cleanup)
    } catch {
      // Silently degrade
    }
  }

  private ensureLinuxPlayers(): void {
    if (this.linuxProbed) return
    this.linuxProbed = true
    const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
    this.linuxMp3Player = this.findFirstAvailable(LINUX_MP3_PLAYERS, pathDirs)
    this.linuxWavPlayer = this.findFirstAvailable(LINUX_WAV_PLAYERS, pathDirs)
  }

  private findFirstAvailable(candidates: LinuxPlayer[], pathDirs: string[]): LinuxPlayer | null {
    for (const candidate of candidates) {
      for (const dir of pathDirs) {
        const full = path.join(dir, candidate.bin)
        try {
          if (fs.statSync(full).isFile()) {
            fs.accessSync(full, fs.constants.X_OK)
            return candidate
          }
        } catch {
          // Not present, is a directory, or not executable
        }
      }
    }
    return null
  }

  private sendWinCommand(cmd: string): void {
    const worker = this.ensureWinWorker()
    if (!worker?.stdin?.writable || worker.stdin.destroyed) return
    try {
      worker.stdin.write(`${cmd}\n`, () => {
        // Callback prevents unhandled error propagation on async write failure
      })
    } catch {
      if (this.winWorker === worker) this.winWorker = null
    }
  }

  private ensureWinWorker(): ChildProcess | null {
    if (this.disposed) return null
    if (this.winWorker && !this.winWorker.killed && this.winWorker.exitCode === null) {
      return this.winWorker
    }
    if (this.winRestarts >= MAX_WIN_WORKER_RESTARTS) {
      return null
    }
    this.winRestarts += 1

    const clickB64 = Buffer.from(this.keySoundPaths.click, 'utf8').toString('base64')
    const wrongB64 = Buffer.from(this.keySoundPaths.wrong, 'utf8').toString('base64')
    const successB64 = Buffer.from(this.keySoundPaths.success, 'utf8').toString('base64')

    const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName PresentationCore
function Decode-B64([string]$b64) {
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))
}
$keys = @{}
foreach ($pair in @(@('click','${clickB64}'), @('wrong','${wrongB64}'), @('success','${successB64}'))) {
  try {
    $p = Decode-B64 $pair[1]
    if (Test-Path -LiteralPath $p) {
      $sp = New-Object System.Media.SoundPlayer $p
      $sp.LoadAsync()
      $keys[$pair[0]] = $sp
    }
  } catch {}
}
$voicePlayer = $null
try {
  $voicePlayer = New-Object System.Windows.Media.MediaPlayer
} catch {}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'EXIT') { break }
  if ($line.StartsWith('KEY ')) {
    $k = $line.Substring(4).Trim()
    if ($keys.ContainsKey($k)) {
      try { $keys[$k].Play() } catch {}
    }
  } elseif ($line.StartsWith('VOICE ')) {
    if ($null -ne $voicePlayer) {
      try {
        $uriStr = Decode-B64 ($line.Substring(6).Trim())
        $voicePlayer.Stop()
        $voicePlayer.Close()
        $voicePlayer.Open([Uri]::new($uriStr))
        $voicePlayer.Play()
      } catch {}
    }
  } elseif ($line -eq 'STOP_VOICE') {
    if ($null -ne $voicePlayer) {
      try {
        $voicePlayer.Stop()
        $voicePlayer.Close()
      } catch {}
    }
  }
}
if ($null -ne $voicePlayer) {
  try { $voicePlayer.Close() } catch {}
}
`
    const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64')
    try {
      const worker = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodedCommand],
        {
          stdio: ['pipe', 'ignore', 'ignore'],
          windowsHide: true,
        },
      )
      this.winWorker = worker
      const dropWorker = () => {
        if (this.winWorker === worker) this.winWorker = null
      }
      worker.once('exit', dropWorker)
      worker.once('error', dropWorker)
      // Critical: prevent unhandled async EPIPE errors on stdin from crashing the Extension Host
      worker.stdin?.on('error', dropWorker)
      return worker
    } catch {
      return null
    }
  }
}
