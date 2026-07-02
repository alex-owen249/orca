import { TUI_AGENT_CONFIG } from './tui-agent-config'
import type { TuiAgent } from './types'

export type AgentPermissionMode = 'yolo' | 'manual' | 'mixed'

export const YOLO_TUI_AGENT_ARGS: Partial<Record<TuiAgent, string>> = {
  claude: '--dangerously-skip-permissions',
  'claude-agent-teams': '--dangerously-skip-permissions',
  openclaude: '--dangerously-skip-permissions',
  codex: '--dangerously-bypass-approvals-and-sandbox',
  gemini: '--yolo',
  antigravity: '--dangerously-skip-permissions',
  aider: '--yes-always',
  amp: '--dangerously-allow-all',
  kiro: '--trust-all-tools',
  crush: '--yolo',
  autohand: '--unrestricted',
  cline: '--auto-approve true',
  'command-code': '--yolo',
  continue: '--allow "*"',
  cursor: '--yolo',
  kimi: '--yolo',
  'mistral-vibe': '--agent auto-approve',
  'qwen-code': '--approval-mode yolo',
  rovo: '--yolo',
  hermes: '--yolo',
  copilot: '--yolo',
  grok: '--permission-mode bypassPermissions',
  devin: '--permission-mode bypass',
  ante: '--yolo'
}

export const YOLO_TUI_AGENT_ENV: Partial<Record<TuiAgent, Record<string, string>>> = {
  goose: { GOOSE_MODE: 'auto' }
}

const PERMISSION_AGENT_IDS = Object.keys(TUI_AGENT_CONFIG).filter(
  (agent): agent is TuiAgent => agent in YOLO_TUI_AGENT_ARGS || agent in YOLO_TUI_AGENT_ENV
)

function normalizeArgs(value: string | null | undefined): string {
  return value?.trim() ?? ''
}

function sameEnv(
  left: Record<string, string> | null | undefined,
  right: Record<string, string> | null | undefined
): boolean {
  const leftEntries = Object.entries(left ?? {})
  const rightEntries = Object.entries(right ?? {})
  if (leftEntries.length !== rightEntries.length) {
    return false
  }
  return leftEntries.every(([name, value]) => right?.[name] === value)
}

function resolveAgentPermissionMode(args: string, yoloArgs: string): AgentPermissionMode {
  if (!args) {
    return 'manual'
  }
  return args === yoloArgs ? 'yolo' : 'mixed'
}

function resolveAgentEnvPermissionMode(
  env: Record<string, string> | null | undefined,
  yoloEnv: Record<string, string> | undefined
): AgentPermissionMode {
  if (sameEnv(env, {})) {
    return 'manual'
  }
  return sameEnv(env, yoloEnv) ? 'yolo' : 'mixed'
}

function combinePermissionModes(modes: AgentPermissionMode[]): AgentPermissionMode {
  let sawYolo = false
  let sawManual = false
  let sawMixed = false

  for (const mode of modes) {
    if (mode === 'yolo') {
      sawYolo = true
    } else if (mode === 'manual') {
      sawManual = true
    } else {
      sawMixed = true
    }
  }

  if (sawMixed || (sawYolo && sawManual)) {
    return 'mixed'
  }
  return sawYolo ? 'yolo' : 'manual'
}

export function resolveTuiAgentPermissionMode(args: {
  agent: TuiAgent
  agentArgs?: string | null
  agentEnv?: Record<string, string> | null
}): AgentPermissionMode {
  const modes: AgentPermissionMode[] = []
  if (args.agent in YOLO_TUI_AGENT_ARGS) {
    modes.push(
      resolveAgentPermissionMode(
        normalizeArgs(args.agentArgs),
        YOLO_TUI_AGENT_ARGS[args.agent] ?? ''
      )
    )
  }
  if (args.agent in YOLO_TUI_AGENT_ENV) {
    modes.push(resolveAgentEnvPermissionMode(args.agentEnv, YOLO_TUI_AGENT_ENV[args.agent]))
  }

  return combinePermissionModes(modes)
}

export function resolveAgentPermissionModeSummary(args: {
  agentDefaultArgs?: Partial<Record<TuiAgent, string>> | null
  agentDefaultEnv?: Partial<Record<TuiAgent, Record<string, string>>> | null
}): AgentPermissionMode {
  const modes: AgentPermissionMode[] = []

  for (const agent of PERMISSION_AGENT_IDS) {
    modes.push(
      resolveTuiAgentPermissionMode({
        agent,
        agentArgs: args.agentDefaultArgs?.[agent],
        agentEnv: args.agentDefaultEnv?.[agent]
      })
    )
  }

  return combinePermissionModes(modes)
}

// Why: a separate, deliberately loose predicate for the NOTIFICATION gate only.
// resolveAgentPermissionMode above stays EXACT because applyAgentPermissionMode
// depends on `currentArgs === yoloArgs` to decide whether it may rewrite a user's
// flags — loosening it there would silently wipe extra flags. This predicate only
// answers "will this launch auto-approve routine tool gates?" so a routine-gate
// notification can be suppressed without paging on every tool.

function tokenizeArgs(raw: string | null | undefined): string[] {
  const value = raw?.trim()
  if (!value) {
    return []
  }
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (const ch of value) {
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === ' ' || ch === '\t') {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current) {
    tokens.push(current)
  }
  return tokens
}

/** Value of `--flag value` or `--flag=value` / `-f value` / `-f=value`. */
function flagValueAt(tokens: string[], index: number, names: string[]): string | undefined {
  const token = tokens[index]
  for (const name of names) {
    if (token === name) {
      return tokens[index + 1]
    }
    if (token.startsWith(`${name}=`)) {
      return token.slice(name.length + 1)
    }
  }
  return undefined
}

function codexArgsAutoApprove(raw: string | null | undefined): boolean {
  const tokens = tokenizeArgs(raw)
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    // Full bypass, or --full-auto (auto-approves in-sandbox tool gates).
    if (token === '--dangerously-bypass-approvals-and-sandbox' || token === '--full-auto') {
      return true
    }
    const approval = flagValueAt(tokens, index, ['--ask-for-approval', '-a'])
    if (approval && approval.trim().toLowerCase() === 'never') {
      return true
    }
    const config = flagValueAt(tokens, index, ['--config', '-c'])
    if (config) {
      // Why: gate on approval_policy specifically — a wider sandbox alone does
      // not disable the approval prompt, so only 'never' means no routine gate.
      const normalized = config.replace(/\s+/g, '').replace(/["']/g, '').toLowerCase()
      if (normalized === 'approval_policy=never') {
        return true
      }
    }
  }
  return false
}

function argsContainYoloPhrase(args: string, phrase: string): boolean {
  if (!args || !phrase) {
    return false
  }
  // Why: whitespace-bounded so '--yolo' does not match '--yolo-extended', and a
  // multi-token phrase like '--permission-mode bypassPermissions' matches as a unit.
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(args)
}

function envContainsAll(
  env: Record<string, string> | null | undefined,
  required: Record<string, string> | undefined
): boolean {
  const entries = Object.entries(required ?? {})
  if (entries.length === 0) {
    return false
  }
  return entries.every(([name, value]) => env?.[name] === value)
}

/**
 * True when the launch will auto-approve routine tool gates (yolo / bypass /
 * approval_policy=never). Accepts any agent string; unknown agents return false.
 * Codex uses a token-aware matcher (order-insensitive, recognizes --full-auto,
 * --ask-for-approval never, --config approval_policy=never); other agents match
 * the known yolo phrase anywhere in the arg string, so extra flags don't hide it.
 */
export function tuiAgentArgsAutoApprove(args: {
  agent: string
  agentArgs?: string | null
  agentEnv?: Record<string, string> | null
}): boolean {
  const { agent } = args
  if (agent === 'codex' && codexArgsAutoApprove(args.agentArgs)) {
    return true
  }
  if (agent !== 'codex' && agent in YOLO_TUI_AGENT_ARGS) {
    const yoloArgs = YOLO_TUI_AGENT_ARGS[agent as TuiAgent] ?? ''
    if (yoloArgs && argsContainYoloPhrase(normalizeArgs(args.agentArgs), yoloArgs)) {
      return true
    }
  }
  if (agent in YOLO_TUI_AGENT_ENV) {
    if (envContainsAll(args.agentEnv, YOLO_TUI_AGENT_ENV[agent as TuiAgent])) {
      return true
    }
  }
  return false
}

export function applyAgentPermissionMode(args: {
  mode: Exclude<AgentPermissionMode, 'mixed'>
  agentDefaultArgs?: Partial<Record<TuiAgent, string>> | null
  agentDefaultEnv?: Partial<Record<TuiAgent, Record<string, string>>> | null
}): {
  agentDefaultArgs: Partial<Record<TuiAgent, string>>
  agentDefaultEnv: Partial<Record<TuiAgent, Record<string, string>>>
} {
  const nextArgs = { ...args.agentDefaultArgs }
  const nextEnv = { ...args.agentDefaultEnv }

  for (const agent of PERMISSION_AGENT_IDS) {
    if (agent in YOLO_TUI_AGENT_ARGS) {
      const yoloArgs = YOLO_TUI_AGENT_ARGS[agent] ?? ''
      const currentArgs = normalizeArgs(nextArgs[agent])
      if (!currentArgs || currentArgs === yoloArgs) {
        nextArgs[agent] = args.mode === 'yolo' ? yoloArgs : ''
      }
    }

    if (agent in YOLO_TUI_AGENT_ENV) {
      const yoloEnv = YOLO_TUI_AGENT_ENV[agent]
      const currentEnv = nextEnv[agent]
      if (sameEnv(currentEnv, {}) || sameEnv(currentEnv, yoloEnv)) {
        nextEnv[agent] = args.mode === 'yolo' ? { ...yoloEnv } : {}
      }
    }
  }

  return { agentDefaultArgs: nextArgs, agentDefaultEnv: nextEnv }
}
