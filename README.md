# Delta Explorer

**An AI helper for learning anything.** Ask a question, then dig into any part of the answer
without losing your place: expand a phrase inline, branch it onto a canvas, and follow the
passages the answer itself points you to. Bring your own model; everything stays on your machine.

![A canvas in Delta Explorer: an answer about gradient descent with a live graph, and two cards
branched from it, a step-by-step trace and a concept map](docs/screenshots/canvas.png)

<p align="center">
  <a href="https://github.com/naromil/delta-explorer/releases/latest"><b>Download for Linux, macOS or Windows</b></a>
  ·
  <a href="apps/extension">Firefox and Chrome extension</a>
  ·
  <a href="#development">Build from source</a>
</p>

## Think on a canvas

Draw a rectangle and ask. The card grows to fit its answer, and answers can draw what words
explain badly: function graphs with sliders, step-by-step traces, charts, flows, timelines,
concept maps and drawings of their own. Nothing the model writes runs as code. Expand a phrase
in a card and its answer gets a card of its own, joined to where it came from, so a whole line
of questions stays in view.

## Expand anything, right where you read it

![The chat view: an answer about hash tables with an inline expansion open in the middle of a
sentence, and a guidance mark on "hash function" asking "What makes a hash function
good?"](docs/screenshots/chat.png)

Select any words in an answer and press `Ctrl+E` (or right-click) for a definition, an
explanation or your own question. The answer opens inline as a foldable frame, knows the
conversation so far, and can nest. After each answer, dashed **guidance marks** point at a few
passages worth exploring: where the answer stops short (_Explore_), or where it pushes against
what you probably think (_Delta_). Hover one to expand it or silence it.

## Look things up over any app

![The look-up popup with a paragraph about photosynthesis as context and an answer about how
its two stages connect](docs/screenshots/lookup.png)

`Ctrl+Shift+D` opens an always-on-top popup over whatever you are reading. It can take the
clipboard or a screen capture (read locally with OCR) as context, and any look-up continues in
the full chat.

## And also

- **It learns how you learn.** A background pass turns your conversations into private markdown
  notes about what you know and how you like to be taught, and every answer reads them. You can
  browse and edit the notes in the Knowledge view.
- **Your own materials.** Drag notes, slides or PDFs onto a canvas or the chat box, and that
  conversation reads them (read-only) and cites the file and page.
- **Links, read.** Paste a link into a question and the answer reads the page (or the PDF) and can
  follow its links. It never searches the web or opens an address nobody gave it.
- **Any model.** OpenAI, Anthropic, Google, OpenRouter, Mistral, Groq, DeepSeek, xAI, Together, Ollama,
  LM Studio, any OpenAI-compatible endpoint, or your Claude Code login.
- **Private by default.** Conversations and notes live on your disk, API keys are encrypted with
  the OS keychain, and there is no account or telemetry.
- **In the browser too.** The [extension](apps/extension) brings inline expansions, look-ups,
  chat and the canvas to any web page, and can turn the page itself into a canvas.

See the [desktop README](apps/desktop/README.md) for the full feature list and packaging.

## Development

Requires Node.js 22+. This repository is a monorepo with npm workspaces:

| Path                               | What it is                                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [`apps/desktop`](apps/desktop)     | The Electron app: chat, canvas, and a screen-aware look-up popup on a global hotkey                             |
| [`apps/extension`](apps/extension) | The Firefox and Chrome extension: inline page expansions, a toolbar look-up, chat, and any web page as a canvas |
| [`packages/core`](packages/core)   | The TypeScript both apps run: canvas model and layout, rich text, conversations, prompts, context budget        |
| [`packages/ui`](packages/ui)       | The React UI both apps render: the canvas, markdown answers and inline expansions                               |

```bash
npm install
npm run dev              # the desktop app, with hot reload
npm run build:extension  # the extension, into apps/extension/dist/{firefox,chrome}
```

Load `apps/extension/dist/firefox/manifest.json` from `about:debugging` in Firefox, or
`apps/extension/dist/chrome/` with **Load unpacked** in Chrome (`npm run dev:extension` rebuilds
on every change, into `dist/dev/`; see the [extension README](apps/extension/README.md)).

Before committing, run the full check: typecheck, lint, tests, formatting and the extension build.

```bash
npm run verify
```

See [`AGENTS.md`](AGENTS.md) for the architecture.

## License

MIT — see [LICENSE.md](LICENSE.md).
