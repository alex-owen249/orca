import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session-resume'
import { getSyntheticAgentTitleProfile } from '../../../../shared/synthetic-agent-title'
import { tuiAgentArgsAutoApprove } from '../../../../shared/tui-agent-permissions'
import type { AgentCompletionStatusSnapshot } from './agent-completion-coordinator-types'
import { useAppStore } from '@/store'

// Why: named for Codex historically, but this is now the agent-agnostic
// routine-gate attention gate — a per-tool permission that the launch mode
// auto-approves should not page the user. A genuine 'blocking' pause is never
// suppressed. (Follow-up: rename file to agent-attention-notification-gate.ts.)

const ATTENTION_PERMISSION_STATES = ['waiting', 'blocked'] as const

export type CodexAutoApprovalStatusContext = {
  paneKey: string
  tabId?: string
  terminalHandle?: string
  launchToken?: string
  providerSession?: AgentProviderSessionMetadata
  existingProviderSession?: AgentProviderSessionMetadata
}

function isAttentionPermissionState(
  state: AgentCompletionStatusSnapshot['state']
): state is (typeof ATTENTION_PERMISSION_STATES)[number] {
  return ATTENTION_PERMISSION_STATES.some((permissionState) => permissionState === state)
}

export function shouldSuppressCodexAutoApprovalStatus(
  payload: AgentCompletionStatusSnapshot,
  context: CodexAutoApprovalStatusContext
): boolean {
  // Why: a genuine block always pages; only a routine (or not-yet-classified)
  // gate is eligible for permission-mode suppression.
  if (payload.attentionKind === 'blocking' || !isAttentionPermissionState(payload.state)) {
    return false
  }
  const agentType = payload.agentType
  if (!agentType) {
    return false
  }

  const state = useAppStore.getState()
  if (typeof state.getAgentLaunchConfigForStatusMetadata !== 'function') {
    return false
  }

  const launchConfig = state.getAgentLaunchConfigForStatusMetadata({
    paneKey: context.paneKey,
    agentType,
    tabId: context.tabId,
    terminalHandle: context.terminalHandle,
    launchToken: context.launchToken,
    providerSession: context.providerSession,
    existingProviderSession: context.existingProviderSession
  })
  // Why: fail OPEN when the launch config can't be resolved (SSH/resumed panes).
  // A spurious routine banner costs one banner; silently dropping a real
  // needs-input would stall the user with no signal.
  if (!launchConfig) {
    return false
  }

  return tuiAgentArgsAutoApprove({
    agent: agentType,
    agentArgs: launchConfig.agentArgs,
    agentEnv: launchConfig.agentEnv
  })
}

export function shouldSuppressCodexAutoApprovalSyntheticTitle(
  title: string,
  context: CodexAutoApprovalStatusContext
): boolean {
  if (title !== getSyntheticAgentTitleProfile('codex')?.permissionLabel) {
    return false
  }

  return shouldSuppressCodexAutoApprovalStatus(
    { state: 'waiting', prompt: '', agentType: 'codex' },
    context
  )
}

export function createCodexAutoApprovalHookCompletionSuppressor(
  paneKey: string,
  getContext?: () => Omit<CodexAutoApprovalStatusContext, 'paneKey'>
): (payload: AgentCompletionStatusSnapshot) => boolean {
  return (payload) =>
    shouldSuppressCodexAutoApprovalStatus(payload, {
      paneKey,
      ...getContext?.()
    })
}
