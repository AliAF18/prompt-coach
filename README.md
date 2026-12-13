# prompt-coach

A Claude Code plugin that checks the prompt draft and suggests a stronger version. It shows a small band above the prompt while you type, with a score, the most important gaps, and an Improve button.

## What it checks

- Code requests: missing code, error text, expected behavior, output format, constraints, success criteria.
- Writing requests: audience, tone, length, constraints, what the text must achieve.
- Research and planning requests: scope, sources, constraints, output.
- General requests: context, output format, constraints, success criteria.
- Too short, unclear "fix this" requests, wall-of-text, and all caps.

It does not invent missing facts. The improved prompt keeps your words and adds labelled sections with bracketed placeholders such as `[the exact error]`.

## Use

The band appears above the prompt when the draft scores below 80/100. It shows the score and the two biggest gaps. Press **Improve** to put the structured version in the prompt box, review it, and press Enter.

For a full report, use the command:

```text
/prompt-coach
/prompt-coach --apply
/prompt-coach fix this bug
/prompt-coach --apply fix this bug
/prompt-coach --ollama <model> fix this bug
```

- `/prompt-coach` improves the current draft, or the last submitted prompt if the box is empty.
- `--apply` puts the result in the prompt box.
- `--ollama <model>` asks a local Ollama model on `http://127.0.0.1:11434` for a rewrite in addition to the rule-based draft. The rule-based result is still shown and used if the model call fails.

## Install

In a Claude Code terminal session:

```text
/plugin install prompt-coach --marketplace AliAF18/prompt-coach
```

From a shell:

```text
claude plugin install prompt-coach --marketplace AliAF18/prompt-coach
```

For local development, run a session with the plugin folder:

```text
claude --plugin-dir <path-to-this-folder>
```

The plugin is a function-hooks mod. It was built and tested on Claude Code 2.1.346.

## Privacy

The rule-based checks run locally and make no network calls. The band and the last prompt live in the session state, not in a history file. The optional `--ollama` path sends the prompt only to your local Ollama server.

## Limits

- The checks are heuristics and English-first. Other languages still get the general structure checks; `--ollama` keeps the prompt's language.
- They catch common gaps, not every weak prompt.
- It only improves structure and specificity. It cannot know facts you did not provide.
- The Ollama rewrite depends on the local model and can be slow or inconsistent. Review it.
- The band needs a surface that draws the area above the prompt. The command works wherever slash commands run.

## License

MIT. See [LICENSE](LICENSE).
