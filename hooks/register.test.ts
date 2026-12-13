import { expect, test } from 'claude-code/testing'

import {
  analyzePrompt,
  buildImprovedPrompt,
  buildOllamaPrompt,
  cleanModelOutput,
  formatBand,
  parseCommandArgs,
  parseOllamaResponse,
} from './register'

test('a vague request gets concrete sections', () => {
  const analysis = analyzePrompt('fix this')

  expect(analysis).not.toBeNull()
  if (!analysis) return
  expect(analysis.score).toBeLessThan(50)
  expect(analysis.issues.map(issue => issue.code)).toContain('unclear-reference')
  expect(analysis.issues.map(issue => issue.code)).toContain('missing-context')

  const improved = buildImprovedPrompt('fix this', analysis)

  expect(improved).toContain('Task:')
  expect(improved).toContain('Context:')
  expect(improved).toContain('Output:')
  expect(improved).not.toContain('undefined')

  const reanalysis = analyzePrompt(improved)

  expect(reanalysis).not.toBeNull()
  if (!reanalysis) return
  expect(reanalysis.score).toBeGreaterThanOrEqual(80)
})

test('a simple factual question is left alone', () => {
  expect(analyzePrompt('What is the capital of France?')).toEqual({
    score: 100,
    kind: 'general',
    issues: [],
    summary: 'looks specific',
  })
})

test('a concrete code prompt scores well', () => {
  const analysis = analyzePrompt(
    'Fix the failing test in src/parser.test.ts. Error: TypeError: expected 2 got 3. Expected: 2. Output: a minimal patch and a short explanation. Do not rewrite unrelated code.',
  )

  expect(analysis).not.toBeNull()
  if (!analysis) return
  expect(analysis.score).toBeGreaterThanOrEqual(80)
})

test('a structured prompt gets no duplicate sections', () => {
  const structured =
    'Goal: Add a cache.\nContext: The API is in src/api.ts and gets 200 req/s.\nConstraints: Use Redis 7, do not change the response shape.\nOutput: A patch and a short explanation.\nSuccess criteria: Existing tests pass and p95 stays under 50ms.'
  const analysis = analyzePrompt(structured)

  expect(analysis).not.toBeNull()
  if (!analysis) return
  expect(analysis.issues).toEqual([])
  expect(buildImprovedPrompt(structured, analysis)).toBe(structured)
})

test('a short writing request is flagged but a detailed one is not', () => {
  const vague = analyzePrompt('Write an email to my boss about the delay.')

  expect(vague).not.toBeNull()
  if (!vague) return
  expect(vague.kind).toBe('writing')
  expect(vague.score).toBeLessThan(80)

  const detailed = analyzePrompt(
    'Write a 150-word email to my team explaining the release delay. Tone: direct and calm. Do not blame anyone. Output: plain text.',
  )

  expect(detailed).not.toBeNull()
  if (!detailed) return
  expect(detailed.score).toBeGreaterThanOrEqual(80)
})

test('chat replies and slash commands are ignored', () => {
  expect(analyzePrompt('yes')).toBeNull()
  expect(analyzePrompt('/help')).toBeNull()
  expect(analyzePrompt('   ')).toBeNull()
})

test('the band names the top issues', () => {
  const analysis = analyzePrompt('fix this')

  expect(analysis).not.toBeNull()
  if (!analysis) return
  expect(formatBand(analysis)).toContain('Prompt coach')
  expect(formatBand(analysis)).toContain('unclear reference')
})

test('flags parse in front of the prompt', () => {
  expect(parseCommandArgs('--ollama qwen3:8b --apply fix this')).toEqual({
    apply: true,
    ollamaModel: 'qwen3:8b',
    prompt: 'fix this',
  })
})

test('--ollama without a model is an error', () => {
  const parsed = parseCommandArgs('--ollama')

  expect(parsed.error).toBeDefined()
})

test('the Ollama prompt keeps the original and forbids invention', () => {
  const analysis = analyzePrompt('fix this')

  if (!analysis) throw new Error('expected an analysis')

  const text = buildOllamaPrompt('fix this', analysis, 'Task:\nfix this\nContext:\n- [file]')

  expect(text).toContain('Do not invent facts')
  expect(text).toContain('Original prompt:')
  expect(text).toContain('fix this')
})

test('a fenced model answer is unwrapped', () => {
  expect(cleanModelOutput('```markdown\nTask:\nfix this\n```')).toBe('Task:\nfix this')
  expect(parseOllamaResponse(JSON.stringify({ response: '```\nTask:\nfix this\n```' }))).toBe(
    'Task:\nfix this',
  )
  expect(parseOllamaResponse('not json')).toBeUndefined()
})

test('the command prints a stronger prompt', async ($, on) => {
  on('command.register', () => ({ value: { command: 'prompt-coach' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const result = await $.command.run({
    command: 'prompt-coach',
    args: 'fix this',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  expect(result.text).toContain('Prompt coach')
  expect(result.text).toContain('Stronger prompt')
  expect(result.text).toContain('Context:')
  expect(result.isTextDisplayOnly).toBe(true)
})

test('--apply fills the prompt box', async ($, on) => {
  const filled: string[] = []

  on('command.register', () => ({ value: { command: 'prompt-coach' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const result = await $.command.run({
    command: 'prompt-coach',
    args: '--apply fix this',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  expect(filled.length).toBe(1)
  expect(filled[0]).toContain('Context:')
  expect(result.text).toContain('in the prompt box')
})

test('--ollama adds a model rewrite', async ($, on) => {
  on('command.register', () => ({ value: { command: 'prompt-coach' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('http.fetch', () => ({
    value: {
      status: 200,
      ok: true,
      headers: {},
      text: JSON.stringify({ response: 'Task:\nfix this\nContext:\n- [file]' }),
    },
  }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const result = await $.command.run({
    command: 'prompt-coach',
    args: '--ollama test-model fix this',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  expect(result.text).toContain('Model rewrite (test-model)')
  expect(result.text).toContain('Task:')
})

test('the band draws and the Improve button fills the draft', async ($, on) => {
  const analysis = analyzePrompt('fix this')

  if (!analysis) throw new Error('expected an analysis')

  const filled: string[] = []

  on('state.get', () => ({ value: { value: analysis, version: 1 } }))
  on('prompt.read', () => ({ value: { text: 'fix this', cursor: 8 } }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  const props = {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  } as const

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'prompt-coach',
      surface,
      component: 'AbovePrompt',
      props,
    })

    const line = await ui.find({ type: 'Text', text: /Prompt coach/ })

    expect(line?.text).toContain('Prompt coach')
    expect(await ui.find({ type: 'Button' })).toBeDefined()

    await ui.press({ key: 'improve' })
    await ui.unmount()
  }

  expect(filled.length).toBe(2)
  expect(filled[0]).toContain('Context:')
  expect(filled[1]).toContain('Context:')
})
