// How a toast is shown on each platform, and the texts it carries, as pure
// functions: no `$`, so tests call them directly.

export type Platform = 'windows' | 'wsl' | 'macos' | 'linux'

export type Toast = { title: string; body: string }

/** A command to run with no shell: the text travels as argv or stdin, never inside a script. */
export type Command = { argv: string[]; stdin?: string }

// WinRT toast through Windows PowerShell, which every Windows 10/11 has. The
// title and body arrive as JSON on stdin; the AppUserModelID is PowerShell's
// own, so no shortcut or registration is needed.
//
// PowerShell decodes stdin with the console code page (CP866, CP1251, ...), so
// the JSON is sent as ASCII alone, see asciiJson.
const WINDOWS_SCRIPT = [
  '$toast = [Console]::In.ReadToEnd() | ConvertFrom-Json',
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
  '$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
  "$text = $xml.GetElementsByTagName('text')",
  '$text.Item(0).AppendChild($xml.CreateTextNode($toast.title)) > $null',
  '$text.Item(1).AppendChild($xml.CreateTextNode($toast.body)) > $null',
  "$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))',
].join('; ')

// AppleScript reads the texts from its argv, so they are never parsed as code.
const MACOS_SCRIPT = ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv)', 'end run']

/** JSON with every non-ASCII character as a `\uXXXX` escape: the same text in any code page. */
export const asciiJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u0080-￿]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

export function toastCommand(platform: Platform, toast: Toast): Command {
  if (platform === 'windows' || platform === 'wsl') {
    return {
      argv: [platform === 'wsl' ? 'powershell.exe' : 'powershell', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_SCRIPT],
      stdin: asciiJson(toast),
    }
  }
  if (platform === 'macos') {
    return { argv: ['osascript', ...MACOS_SCRIPT.flatMap(line => ['-e', line]), toast.title, toast.body] }
  }
  // notify-send reads backslash escapes in the body, not in the title: `C:\new` came out on two lines
  return { argv: ['notify-send', '--app-name=Claude Code', '--', toast.title, toast.body.replace(/\\/g, '\\\\')] }
}

/** `42s`, `2m 3s`, `1h 5m`, as Claude Code writes durations. */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/**
 * A line without its Markdown emphasis. Code spans keep their text as it is,
 * and an underscore inside a word is part of a name, not a mark:
 * `test_utils.py` stays, `_done_` is `done`.
 */
const plain = (line: string) =>
  line
    .split('`')
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/\*/g, '').replace(/(^|[^\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '$1')))
    .join('')

/** The first non-empty line, Markdown marks dropped, cut to `max` characters. A code fence's own line is skipped. */
export function firstLine(text: string, max = 140): string {
  const line =
    text
      .split('\n')
      .map(part => (/^\s*(```|~~~)/.test(part) ? '' : plain(part.replace(/^[#>*\-\s]+/, '')).trim()))
      .find(part => part.length > 0) ?? ''

  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** `Claude Code · claude-mods`: the project folder tells two sessions apart. */
export function title(cwd: string): string {
  const folder = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop()
  return folder ? `Claude Code · ${folder}` : 'Claude Code'
}

/** How a finished turn is told, by why it ended: an API error or a refusal is not `Done`. */
const ENDED: Record<string, string> = { error: 'Stopped by an error after', refusal: 'Refused after' }

export const doneToast = (cwd: string, durationMs: number, answer: string, reason = 'answer'): Toast => ({
  title: title(cwd),
  body: [`${ENDED[reason] ?? 'Done in'} ${formatDuration(durationMs)}`, firstLine(answer)].filter(Boolean).join(': '),
})

export const permissionToast = (cwd: string, message: string): Toast => ({
  title: title(cwd),
  body: `Needs permission: ${firstLine(message) || 'a tool call is waiting'}`,
})

export const questionToast = (cwd: string, question: string): Toast => ({
  title: title(cwd),
  body: `Question: ${firstLine(question) || 'Claude is asking you something'}`,
})

/** What ci-budget keeps in its `snapshot` state, as far as a budget notification reads it. */
export type BudgetSnapshot = {
  owner?: unknown
  period?: unknown
  source?: unknown
  percent?: unknown
  quotaMinutes?: unknown
  includedMinutes?: unknown
}

/**
 * Which budget notification a measurement is worth: 2 at 100% or more, 1 from
 * the threshold, 0 below it or without exact billing numbers.
 */
export function budgetLevel(snapshot: BudgetSnapshot, threshold: number): 0 | 1 | 2 {
  if (snapshot.source !== 'billing' || typeof snapshot.percent !== 'number') return 0
  if (snapshot.percent >= 100) return 2
  return snapshot.percent >= threshold ? 1 : 0
}

export const budgetToast = (cwd: string, snapshot: BudgetSnapshot): Toast => {
  const used = typeof snapshot.quotaMinutes === 'number' ? Math.round(snapshot.quotaMinutes) : undefined
  const included = typeof snapshot.includedMinutes === 'number' ? snapshot.includedMinutes : undefined
  const minutes = used !== undefined && included !== undefined ? ` (${used} of ${included} minutes)` : ''
  return {
    title: title(cwd),
    body: `Actions budget: ${String(snapshot.owner)} has used ${String(snapshot.percent)}% of its included minutes this month${minutes}`,
  }
}

/** The push text: title and body in one line, under the 200 characters a phone shows. */
export function pushMessage(toast: Toast, max = 200): string {
  const text = `${toast.title}: ${toast.body}`
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** Why Claude Code sent no push, said so the person knows what, if anything, to do. */
export function pushReason(reason: string | undefined): string {
  if (reason === 'user_present') return 'you are at this terminal, so Claude Code holds it; it reaches your phone when you are away.'
  if (reason === 'config_off') return 'push is off in Claude Code: turn on "Push when Claude decides" in /config (agentPushNotifEnabled).'
  if (reason === 'no_transport') return 'no phone is connected: start Remote Control and sign in to the Claude app with the same account.'
  return `Claude Code did not send it${reason ? ` (${reason})` : ''}.`
}
