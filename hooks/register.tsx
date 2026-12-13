import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Analysis, Issue, PromptKind } from '../types'

const COMMAND = 'prompt-coach'
const OLLAMA_URL = 'http://127.0.0.1:11434'
const BAND_SCORE = 80

const draftAtom = atom({ plugin: 'prompt-coach', key: 'draft' } as const, null)
const lastAtom = atom({ plugin: 'prompt-coach', key: 'last' } as const, null)

const CHAT_RE =
  /^(?:yes|no|ok(?:ay)?|sure|thanks|thank you|continue|go on|go ahead|do it|sounds good|nice|cool|great|done|stop|wait|lol|haha)[.!?]*$/i
const CODE_RE =
  /\b(?:bug|error|exception|traceback|stack trace|function|method|script|test|compile|syntax|api|sql|python|javascript|typescript|java|rust|golang|react|vue|docker|regex|crash|segfault|panic|repo|git|code)\b/i
const WRITING_RE =
  /\b(?:write|rewrite|draft|email|article|post|blog|summary|summarize|essay|cover letter|readme|documentation|tweet|linkedin|message|reply)\b/i
const RESEARCH_RE =
  /\b(?:research|compare|sources?|evidence|explain|analy[sz]e|literature|market|competitor)\b/i
const PLANNING_RE =
  /\b(?:plan|roadmap|steps|schedule|strategy|organize|outline|checklist|milestone)\b/i
const CODE_BLOCK_RE = /```|~~~/
const FILE_RE =
  /\b[\w./\\-]+\.(?:py|js|ts|tsx|jsx|java|c|cc|cpp|h|hpp|cs|go|rs|rb|php|html|css|scss|sql|json|yaml|yml|toml|md|txt|sh|ps1|bat|ini|cfg|xml)\b/i
const PATH_RE = /(?:^|\s)(?:\.{0,2}\/|[\w.-]+\/)[\w./-]+/
const ERROR_RE =
  /\b(?:traceback|exception|error|failed|failing|assert(?:ion)?|segfault|panic|exit code|stack trace|errno)\b|(?:^|\s)E\d{3,}\b/i
const OUTPUT_RE =
  /\b(?:json|yaml|yml|markdown|md|csv|table|bullets?|list|numbered|code block|diff|patch|plain text|short|brief|concise|detailed|words?|sentences?|paragraphs?|format|return only|output)\b/i
const CONSTRAINTS_RE =
  /\b(?:must|should|don't|do not|only|without|avoid|use|limit|max(?:imum)?|min(?:imum)?|under|over|at most|at least|exactly|version|framework|compatible|keep|preserve|no more than|no less than)\b/i
const SUCCESS_RE =
  /\b(?:expected|expect|should|so that|acceptance|test|verify|goal|success|works?|fails?|behav(?:e|es|ior)|result|correct|pass(?:es)?)\b/i
const CONTEXT_RE =
  /\b(?:context|currently|right now|background|because|after|before|when i|i'?m using|i am using|the goal|use case)\b/i
const AUDIENCE_RE =
  /\b(?:audience|reader|readers|boss|manager|team|client|customer|colleague|friend|tone|formal|casual|friendly|professional|short|long|brief|detailed|words?|sentences?|paragraphs?)\b/i
const VAGUE_OBJECT_RE =
  /\b(?:fix|improve|change|update|handle|check|review|make|do)\s+(?:this|that|it|things?|stuff)\b/i

function getSections(text: string): Set<string> {
  const found = new Set<string>()
  const re = /^\s*(goal|task|context|constraints?|requirements?|output|format|success|acceptance|examples?)\s*:/gim

  for (const match of text.matchAll(re)) {
    const raw = (match[1] ?? '').toLowerCase()

    if (raw === 'goal' || raw === 'task') found.add('task')
    else if (raw === 'context') found.add('context')
    else if (raw.startsWith('constraint') || raw.startsWith('requirement')) found.add('constraints')
    else if (raw === 'output' || raw === 'format') found.add('output')
    else if (raw.startsWith('success') || raw.startsWith('acceptance')) found.add('success')
    else if (raw.startsWith('example')) found.add('examples')
  }

  return found
}

function countMatches(text: string, pattern: RegExp): number {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const matches = text.match(new RegExp(pattern.source, flags))

  return matches ? matches.length : 0
}

function detectKind(text: string): PromptKind {
  const scores: Array<[PromptKind, number]> = [
    [
      'code',
      countMatches(text, CODE_RE) +
        (CODE_BLOCK_RE.test(text) ? 2 : 0) +
        (FILE_RE.test(text) || PATH_RE.test(text) ? 1 : 0) +
        (ERROR_RE.test(text) ? 1 : 0),
    ],
    ['writing', countMatches(text, WRITING_RE)],
    ['research', countMatches(text, RESEARCH_RE)],
    ['planning', countMatches(text, PLANNING_RE)],
  ]

  scores.sort((a, b) => b[1] - a[1])

  const best = scores[0]

  if (!best || best[1] <= 0) return 'general'

  return best[0]
}

function isSimpleQuestion(text: string, kind: PromptKind): boolean {
  if (kind !== 'general' || text.length > 240) return false
  if (!/\?\s*$/.test(text)) return false
  if (!/^(?:what|why|how|who|when|where|which|can|could|is|are|does|do|should|would)\b/i.test(text)) {
    return false
  }

  return !CODE_BLOCK_RE.test(text) && !FILE_RE.test(text) && !ERROR_RE.test(text)
}

export function analyzePrompt(raw: string): Analysis | null {
  const text = raw.trim()

  if (!text) return null
  if (text.startsWith('/')) return null
  if (CHAT_RE.test(text)) return null

  const kind = detectKind(text)
  const sections = getSections(text)

  if (isSimpleQuestion(text, kind)) {
    return { score: 100, kind, issues: [], summary: 'looks specific' }
  }

  const issues: Issue[] = []
  const add = (code: string, title: string, detail: string, severity: 1 | 2 | 3) => {
    if (!issues.some(issue => issue.code === code)) {
      issues.push({ code, title, detail, severity })
    }
  }

  const hasCodeBlock = CODE_BLOCK_RE.test(text)
  const hasFile = FILE_RE.test(text) || PATH_RE.test(text)
  const hasError = ERROR_RE.test(text)
  const hasContext =
    hasCodeBlock || hasFile || hasError || CONTEXT_RE.test(text) || sections.has('context')
  const hasOutput = OUTPUT_RE.test(text) || sections.has('output')
  const hasConstraints = CONSTRAINTS_RE.test(text) || sections.has('constraints')
  const hasSuccess = SUCCESS_RE.test(text) || sections.has('success')
  const hasAudience = AUDIENCE_RE.test(text) || sections.has('context')
  const short = text.length < 20

  if (short) {
    add(
      'too-short',
      'Too short to act on',
      'Add the request, the relevant context, and what a good answer looks like.',
      3,
    )
  }

  if (kind === 'code') {
    if (!hasCodeBlock && !hasFile && !hasError && !sections.has('context')) {
      add(
        'no-code',
        'No code or error text',
        'Paste the failing code, the exact error or stack trace, and the file it is in.',
        3,
      )
    } else if (!hasError && !sections.has('context')) {
      add(
        'no-error',
        'No error or expected behavior',
        'Add what happens now, what you expected instead, and the exact error if there is one.',
        2,
      )
    }
    if (!hasOutput) {
      add(
        'missing-output',
        'Missing output format',
        'Say whether you want a patch, a diff, a full file, or a short explanation.',
        2,
      )
    }
    if (!hasConstraints) {
      add(
        'missing-constraints',
        'Missing constraints',
        'Name the language/framework/version, what must not change, and any test that must pass.',
        1,
      )
    }
    if (!hasSuccess) {
      add(
        'missing-success',
        'Missing success criteria',
        'State how we will know the fix worked: the expected behavior or a passing test.',
        1,
      )
    }
  } else if (kind === 'writing') {
    if (!hasAudience) {
      add(
        'missing-audience',
        'Missing audience or tone',
        'Say who will read it, the tone you want, and roughly how long it should be.',
        2,
      )
    }
    if (!hasOutput) {
      add(
        'missing-output',
        'Missing format or length',
        'Say whether you want the final text, a draft, bullets, or a short note, and how long.',
        1,
      )
    }
    if (!hasConstraints) {
      add(
        'missing-constraints',
        'Missing constraints',
        'Add facts that must not be invented, points to avoid, and the length or tone limits.',
        1,
      )
    }
    if (!hasSuccess) {
      add(
        'missing-success',
        'Missing success criteria',
        'Say what the text must achieve for the reader.',
        1,
      )
    }
  } else if (kind === 'research') {
    if (!hasContext) {
      add(
        'missing-context',
        'Missing scope',
        'Say what you already know, the decision this supports, and the time range or source types to prefer.',
        2,
      )
    }
    if (!hasOutput) {
      add(
        'missing-output',
        'Missing output format',
        'Say whether you want a short answer, a comparison, a source list, or a longer memo.',
        1,
      )
    }
    if (!hasConstraints) {
      add(
        'missing-constraints',
        'Missing source constraints',
        'Name the sources to prefer or avoid and how current the information must be.',
        1,
      )
    }
  } else if (kind === 'planning') {
    if (!hasContext) {
      add(
        'missing-context',
        'Missing background',
        'Add the goal, deadline, people involved, and what has already been tried.',
        2,
      )
    }
    if (!hasConstraints) {
      add(
        'missing-constraints',
        'Missing constraints',
        'Name the budget, time, tools, and anything that is off-limits.',
        1,
      )
    }
    if (!hasOutput) {
      add(
        'missing-output',
        'Missing output format',
        'Say whether you want a numbered plan, a checklist, or a one-page outline.',
        1,
      )
    }
  } else {
    if (!hasContext) {
      add(
        'missing-context',
        'Missing context',
        'Add the background the answer depends on, including any relevant file, example, or error text.',
        1,
      )
    }
    if (!hasOutput) {
      add(
        'missing-output',
        'Missing output format',
        'Say what you want back and how long it should be.',
        1,
      )
    }
    if (!hasConstraints) {
      add(
        'missing-constraints',
        'Missing constraints',
        'State what to include, avoid, or keep unchanged.',
        1,
      )
    }
    if (!hasSuccess) {
      add(
        'missing-success',
        'Missing success criteria',
        'Say how you will judge whether the answer is right.',
        1,
      )
    }
  }

  if (
    VAGUE_OBJECT_RE.test(text) &&
    !hasCodeBlock &&
    !hasFile &&
    !hasError &&
    !sections.has('context')
  ) {
    add(
      'unclear-reference',
      'Unclear reference',
      'Name the exact file, error, behavior, or outcome that "this" or "it" refers to.',
      2,
    )
  }

  if (text.length > 4000 && !/^\s*(?:[-*]|\d+\.)\s/m.test(text) && sections.size === 0) {
    add(
      'wall-of-text',
      'Hard to scan',
      'Add short sections or bullets for the goal, context, constraints, and output.',
      1,
    )
  }

  if (text.length > 30) {
    const letters = text.replace(/[^A-Za-z]/g, '')
    const upper = letters.replace(/[^A-Z]/g, '').length

    if (letters.length > 20 && upper / letters.length > 0.7) {
      add('shouting', 'All caps', 'Use normal sentence case so the request is easier to read.', 1)
    }
  }

  issues.sort((a, b) => b.severity - a.severity)

  const capped = issues.slice(0, 5)
  let score = 100

  for (const issue of capped) {
    score -= issue.severity === 3 ? 30 : issue.severity === 2 ? 15 : 7
  }
  if (short) score = Math.min(score, 30)
  if (capped.length === 0) score = 100
  score = Math.max(0, Math.min(100, score))

  return {
    score,
    kind,
    issues: capped,
    summary: capped.length
      ? capped
          .slice(0, 2)
          .map(issue => issue.title.toLowerCase())
          .join(', ')
      : 'looks specific',
  }
}

function contextSection(kind: PromptKind): string {
  if (kind === 'code') {
    return 'Context:\n- [the relevant file and a minimal code snippet]\n- [the exact error, stack trace, or failing test]\n- [what happens now, and what you expected instead]'
  }
  if (kind === 'writing') {
    return 'Context:\n- [who will read it and what they already know]\n- [the situation and any facts or source material to use]'
  }
  if (kind === 'research') {
    return 'Context:\n- [what you already know and the decision this supports]\n- [any sources or time range to prefer]'
  }
  if (kind === 'planning') {
    return 'Context:\n- [the goal, deadline, and people involved]\n- [what has already been tried]'
  }

  return 'Context:\n- [the background the answer depends on]\n- [any relevant file, example, or error text]'
}

function outputSection(kind: PromptKind): string {
  if (kind === 'code') {
    return 'Output:\n- [a minimal patch or diff, a full file, or a short explanation]\n- [how much detail you want]'
  }
  if (kind === 'writing') {
    return 'Output:\n- [format: email, message, article, or bullets]\n- [length: about N words]'
  }
  if (kind === 'research') {
    return 'Output:\n- [format: short answer, comparison, source list, or memo]\n- [how much detail]'
  }
  if (kind === 'planning') {
    return 'Output:\n- [format: numbered plan, checklist, or outline]\n- [how much detail]'
  }

  return 'Output:\n- [what you want back]\n- [how long it should be]'
}

function constraintsSection(kind: PromptKind): string {
  if (kind === 'code') {
    return 'Constraints:\n- [language, framework, and version]\n- [what must not change]\n- [any test or command that must pass]'
  }
  if (kind === 'writing') {
    return 'Constraints:\n- [tone and point of view]\n- [what to avoid, and facts not to invent]'
  }
  if (kind === 'research') {
    return 'Constraints:\n- [time range, source types, and depth]\n- [what to exclude]'
  }
  if (kind === 'planning') {
    return 'Constraints:\n- [budget, time, tools, and anything off-limits]'
  }

  return 'Constraints:\n- [what to include, avoid, or keep unchanged]'
}

function successSection(kind: PromptKind): string {
  if (kind === 'code') {
    return 'Success criteria:\n- [the failing case passes]\n- [existing tests still pass]'
  }
  if (kind === 'writing') {
    return 'Success criteria:\n- [the main point the reader should take away]'
  }
  if (kind === 'research') {
    return 'Success criteria:\n- [every claim is sourced and the recommendation follows]'
  }
  if (kind === 'planning') {
    return 'Success criteria:\n- [each step is actionable and the first step can start today]'
  }

  return 'Success criteria:\n- [how you will judge the answer]'
}

export function buildImprovedPrompt(text: string, analysis: Analysis): string {
  const trimmed = text.trim()

  if (analysis.issues.length === 0) return trimmed

  const codes = new Set(analysis.issues.map(issue => issue.code))
  const sections = getSections(trimmed)
  const needContext =
    !sections.has('context') &&
    (codes.has('missing-context') ||
      codes.has('no-code') ||
      codes.has('no-error') ||
      codes.has('missing-audience') ||
      codes.has('missing-scope') ||
      codes.has('unclear-reference'))
  const needOutput = !sections.has('output') && codes.has('missing-output')
  const needConstraints = !sections.has('constraints') && codes.has('missing-constraints')
  const needSuccess = !sections.has('success') && codes.has('missing-success')

  if (!needContext && !needOutput && !needConstraints && !needSuccess) return trimmed

  const parts: string[] = []
  parts.push(sections.size === 0 ? `Task:\n${trimmed}` : trimmed)
  if (needContext) parts.push(contextSection(analysis.kind))
  if (needOutput) parts.push(outputSection(analysis.kind))
  if (needConstraints) parts.push(constraintsSection(analysis.kind))
  if (needSuccess) parts.push(successSection(analysis.kind))

  return parts.join('\n\n').trim()
}

export function formatBand(analysis: Analysis): string {
  return `Prompt coach ${analysis.score}/100 · ${analysis.summary}`
}

type ParsedArgs = {
  apply: boolean
  ollamaModel: string
  prompt: string
  error?: string
}

export function parseCommandArgs(raw: string): ParsedArgs {
  let rest = raw.trim()
  let apply = false
  let ollamaModel = ''
  let error: string | undefined

  while (rest.length > 0) {
    if (rest === '--') {
      rest = ''
      break
    }
    if (rest.startsWith('-- ')) {
      rest = rest.slice(2).trimStart()
      break
    }
    if (rest === '--apply' || rest.startsWith('--apply ')) {
      apply = true
      rest = rest.slice(7).trimStart()
      continue
    }
    if (rest === '--ollama') {
      error = '--ollama needs a model name, for example /prompt-coach --ollama qwen3:8b'
      rest = ''
      break
    }
    if (rest.startsWith('--ollama ')) {
      const after = rest.slice(8).trimStart()
      const match = after.match(/^(\S+)(?:\s+([\s\S]*))?$/)

      if (!match) {
        error = '--ollama needs a model name'
        rest = ''
        break
      }
      const model = match[1]

      if (!model) {
        error = '--ollama needs a model name'
        rest = ''
        break
      }
      ollamaModel = model
      rest = (match[2] ?? '').trim()
      continue
    }
    break
  }

  return { apply, ollamaModel, prompt: rest.trim(), error }
}

export function buildOllamaPrompt(
  source: string,
  analysis: Analysis,
  ruleVariant: string,
): string {
  const issueLines = analysis.issues.map(issue => `- ${issue.title}: ${issue.detail}`).join('\n')

  return [
    'You improve prompts. Rewrite the prompt below so it is clear, specific, and easy to answer.',
    'Do not invent facts, names, numbers, file paths, or requirements.',
    "Keep the user's intent and language.",
    'Put missing details in square brackets for the user to fill in.',
    'Return only the improved prompt, with short section labels. Do not explain what you changed.',
    '',
    'Rule-based issues:',
    issueLines || '- None found.',
    '',
    'Rule-based draft:',
    '---',
    ruleVariant,
    '---',
    '',
    'Original prompt:',
    '---',
    source,
    '---',
  ].join('\n')
}

export function cleanModelOutput(raw: string): string {
  const text = raw.trim()
  const fenced = text.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n```$/)

  const body = fenced?.[1]

  return (body ?? text).trim()
}

export function parseOllamaResponse(raw: string): string | undefined {
  try {
    const data = JSON.parse(raw) as { response?: unknown; error?: unknown }

    if (typeof data.error === 'string' && data.error) return undefined
    if (typeof data.response !== 'string') return undefined

    return cleanModelOutput(data.response) || undefined
  } catch {
    return undefined
  }
}

type ReportOptions = {
  usingLast: boolean
  ruleVariant: string
  modelVariant?: string
  model?: string
  warning?: string
  applied: boolean
  isFilled?: boolean
}

function formatReport(analysis: Analysis, options: ReportOptions): string {
  const lines: string[] = [`Prompt coach: ${analysis.score}/100 · ${analysis.kind}`]

  if (options.usingLast) lines.push('Source: the last submitted prompt.')

  if (analysis.issues.length === 0) {
    lines.push('', 'This prompt already has the pieces I look for. No structural changes needed.')
  } else {
    lines.push('', 'What to fix:')
    for (const issue of analysis.issues) {
      lines.push(`- ${issue.title}: ${issue.detail}`)
    }
  }

  if (options.ruleVariant) {
    lines.push(
      '',
      options.modelVariant ? 'Rule-based draft:' : 'Stronger prompt:',
      options.ruleVariant,
    )
  }
  if (options.modelVariant) {
    lines.push('', `Model rewrite (${options.model ?? 'local model'}):`, options.modelVariant)
  }
  if (options.warning) {
    lines.push('', `Model rewrite unavailable: ${options.warning}`)
  }

  if (options.applied) {
    if (options.isFilled) {
      lines.push('', 'The stronger prompt is in the prompt box. Review it and press Enter.')
    } else if (options.ruleVariant || options.modelVariant) {
      lines.push('', 'Could not fill the prompt box; copy the stronger prompt above.')
    } else {
      lines.push('', 'Nothing to apply; fix the notes above in your prompt.')
    }
  } else if (analysis.issues.length > 0) {
    lines.push(
      '',
      'Run /prompt-coach --apply to put it in the prompt box. Add --ollama MODEL for a local model rewrite.',
    )
  }

  return lines.join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Checks a prompt and suggests a stronger, more specific version.',
      argumentHint: '[--apply] [--ollama MODEL] [prompt]',
    })

    return next(e)
  })

  on('prompt.edit', async ($, e, next) => {
    const result = await next(e)
    const analysis = analyzePrompt(result.text)

    await update($, draftAtom, () => analysis).catch(() => {})

    return result
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta) {
      const analysis = analyzePrompt(e.text)

      if (analysis) {
        await update($, lastAtom, () => ({ text: e.text.trim(), analysis })).catch(() => {})
      }
    }

    return next(e)
  }).catch((_, e, next) => next(e))

  on('command.run', { command: COMMAND }, async ($, e) => {
    const parsed = parseCommandArgs(e.args)

    if (parsed.error) return { text: parsed.error, isTextDisplayOnly: true }

    const draft = await $.prompt.read()
    const stored = await read($, lastAtom)
    const draftText = draft.text.trim()
    const usingLast = !parsed.prompt && !draftText && Boolean(stored?.text)
    const source = (
      parsed.prompt ||
      (draftText && !draftText.startsWith('/') ? draftText : '') ||
      stored?.text ||
      ''
    ).trim()

    if (!source) {
      return {
        text: 'Type a prompt first, or pass one: /prompt-coach fix this bug',
        isTextDisplayOnly: true,
      }
    }

    const analysis = analyzePrompt(source)

    if (!analysis) {
      return {
        text: 'That looks like a short chat reply or a slash command, not a prompt to improve.',
        isTextDisplayOnly: true,
      }
    }

    const ruleVariant = buildImprovedPrompt(source, analysis)
    const ruleChanged = ruleVariant.trim() !== source.trim()
    let modelVariant: string | undefined
    let warning: string | undefined

    if (parsed.ollamaModel) {
      if (analysis.issues.length === 0) {
        warning = 'the prompt already looks specific; no model rewrite was needed'
      } else {
        try {
          const ollamaPrompt = buildOllamaPrompt(source, analysis, ruleVariant)
          const response = await $.http.fetch(`${OLLAMA_URL}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: parsed.ollamaModel,
              prompt: ollamaPrompt,
              stream: false,
              options: { temperature: 0.2, num_predict: 900 },
            }),
            timeoutMs: 120000,
          })

          if (!response.ok) throw new Error(`HTTP ${response.status}`)

          const parsedResponse = parseOllamaResponse(response.text)

          if (!parsedResponse) throw new Error('empty or invalid response')
          modelVariant = parsedResponse
        } catch (error) {
          warning = error instanceof Error ? error.message : String(error)
        }
      }
    }

    const finalVariant = modelVariant ?? (ruleChanged ? ruleVariant : '')
    let isFilled: boolean | undefined

    if (parsed.apply && finalVariant) {
      const filled = await $.prompt.fill({ text: finalVariant, mode: 'replace' })

      isFilled = filled.isFilled
      if (filled.isFilled) {
        await update($, draftAtom, () => analyzePrompt(finalVariant)).catch(() => {})
      }
    }

    return {
      text: formatReport(analysis, {
        usingLast,
        ruleVariant: ruleChanged ? ruleVariant : '',
        modelVariant,
        model: parsed.ollamaModel,
        warning,
        applied: parsed.apply,
        isFilled,
      }),
      isTextDisplayOnly: true,
    }
  }).catch(() => ({
    text: 'prompt-coach hit an error. Try a shorter prompt or run it again.',
    isTextDisplayOnly: true,
  }))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const analysis = await read($, draftAtom)

    if (!analysis || e.props.hasSurvey || analysis.score >= BAND_SCORE) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box>
        <Text dimColor>{formatBand(analysis)} </Text>
        <Button
          key="improve"
          label="Improve"
          onPress={() => {
            void (async () => {
              try {
                const box = await $.prompt.read()
                const current = analyzePrompt(box.text)

                if (!current) return

                const improved = buildImprovedPrompt(box.text, current)

                if (improved.trim() === box.text.trim()) return

                const filled = await $.prompt.fill({ text: improved, mode: 'replace' })

                if (filled.isFilled) {
                  await update($, draftAtom, () => analyzePrompt(improved)).catch(() => {})
                }
              } catch {
                // Leave the draft as it is; the next edit refreshes the band.
              }
            })()
          }}
        />
      </Box>
    )
  })
}
