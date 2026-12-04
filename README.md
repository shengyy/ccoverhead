# ccOverhead

ccOverhead puts context usage, turn growth, prompt-cache warmth and account limits above the Claude Code
prompt. The band appears in the terminal and the desktop app’s Code tab. Type `/ccoverhead` to see what
fills the window and how many tokens remain before auto-compaction. The pane also targets VS Code and mobile.

![Desktop band showing 271k of 1M context tokens, 38 minutes of warm cache, and 5-hour and weekly quota usage](assets/screenshots/desktop.png)

[Terminal, desktop and detail pane previews](https://shengyy.github.io/ccoverhead/)

## Install

Requires Claude Code 2.1.288 or later with mod support. Enable one copy.

- **Anthropic Directory** — In Claude desktop, open **Settings → Plugins → Discover**, search for
  **ccOverhead**, and install the entry from Anthropic Directory. Use the same entry to manage it.
  [Open the listing](https://claude.ai/customize/plugins/id/d9866436-5b36-4af8-83d9-7c066d390bdb%40anthropic-plugin-directory)
- **GitHub marketplace** — Run these commands inside Claude Code.

```text
/plugin marketplace add shengyy/ccoverhead
/plugin install ccoverhead@ccoverhead
/reload-plugins
```

To update a marketplace install, run `/plugin marketplace update ccoverhead`, then
`/plugin update ccoverhead@ccoverhead`. To remove it, run `/plugin uninstall ccoverhead@ccoverhead`.

## Reading the band

| Indicator | What it tells you |
|---|---|
| `ctx` | Used tokens and percentage of the effective context window. With `/autocompact 400k`, 320k reads as 80%. Before the first response, `~` marks Claude Code’s local estimate and `--` means it has no estimate yet. |
| Growth bars and `↑` | Up to seven changes in end-of-turn context since compaction. Bar height compares recent changes, color shows each change’s share of the window, and `↑` gives the latest increase. |
| `cache` | `warm 38m` estimates the time left on the main prompt cache. The lifetime comes from session evidence when available and otherwise from plan limits. `cold` means the prefix may need rebuilding. `rewrote` shows how many tokens a request wrote when it reused little of the previous prefix. |
| `5h`, `7d`, `spend` | Percentage of the reported quota **used**. `↻` counts down to reset. A dim reading came from an earlier session. A gateway can report a spend limit. On a Fable-enabled Max account, Claude Code 2.1.322 exposed only the all-models week to mods. |
| `agent` | One spinner per running agent, up to three with `+N` for the rest. When viewing an agent’s transcript, its last observed input and growth take the place of the main context figures. |
| `cost` | Claude Code’s session cost at API prices, with the latest turn’s increase in parentheses. On a subscription this is a usage reference. |

Cool colors indicate lower usage and warm colors higher usage. Quota and cost appear when Claude Code
supplies them. Open `/ccoverhead` for the context breakdown by category and MCP server, cache hit rate,
quota forecast, and session and agent details. Opening the pane adds nothing to the conversation.

## Privacy

The plugin reads host-reported usage and display metadata. It performs no file I/O, starts no processes,
makes no network or model requests, and sends no telemetry. It does not read prompts, transcripts,
environment variables or credentials.

Session and agent IDs, MCP server names and short agent task descriptions stay in session memory.
Descriptions come from Claude Code and can contain words from your task. Only the last quota reading
(window kind, percentage used and optional reset time) persists in Claude Code’s plugin store, so a new
session can show it until a fresh reading arrives.

## Feedback

For bugs, include the ccOverhead and Claude Code versions and the surface where you saw the problem.
Use fictional examples and omit transcripts and credentials. [Report an issue](https://github.com/shengyy/ccoverhead/issues/new/choose)
or [report a vulnerability privately](https://github.com/shengyy/ccoverhead/security/advisories/new).

Independent project. Claude and Claude Code are trademarks of Anthropic, PBC. [MIT license](LICENSE)
