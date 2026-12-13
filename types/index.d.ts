export type PromptKind = 'code' | 'writing' | 'research' | 'planning' | 'general'

export type Issue = {
  code: string
  title: string
  detail: string
  severity: 1 | 2 | 3
}

export type Analysis = {
  score: number
  kind: PromptKind
  issues: Issue[]
  summary: string
}

export type LastPrompt = {
  text: string
  analysis: Analysis
} | null

declare module 'claude-code' {
  interface PluginState {
    'prompt-coach': {
      draft: Analysis | null
      last: LastPrompt
    }
  }
}
