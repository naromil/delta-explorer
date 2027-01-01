# Delta Explorer

**An AI helper for learning anything.** Ask a question, then dig into any part of the answer
without losing your place. The conversation reads down the middle like a page, and everything you
open from it stands beside it or lies on top. Bring your own model; everything stays on your machine.

![The canvas in Delta Explorer: an answer about gradient descent with the next question joined below
it, a live graph card and a branch on its left, and the expansions of two of its terms beside
it](docs/screenshots/canvas.png)

<p align="center">
  <a href="https://github.com/naromil/delta-explorer/releases/latest"><b>Download for Linux, macOS or Windows</b></a>
  ·
  <a href="apps/extension">Firefox and Chrome extension</a>
  ·
  <a href="#development">Build from source</a>
</p>

## Expansions, in layers

![The expansion of "learning rate" open over the answer it came from, with a step-by-step trace inside
and an expansion of its own beside it, while the thread behind is gray](docs/screenshots/layers.png)

Select any words and press `Ctrl+E`, with a question of your own or none. The answer opens as a card
**on top of the one you were reading**, right under the words it explains, and the thread behind it
goes gray but stays exactly where it was. Expand something in there and you are one layer deeper. `B`
or a click on the gray brings you back to the line you left, and a click on a gray title opens it.

When you are not reading them, expansions wait beside the text as titles, level with their words.

## Cards that draw

When words explain something badly, or you ask to see it, the model draws a **visual card** next to its answer: function
graphs with sliders, step-by-step traces, charts, flows, timelines, networks, concept maps, and
drawings of its own that move as you drag. You can drag **t** in the graph above and watch the slope
change. The model writes a description and the app draws it; nothing it writes runs as code.

## A thread that stays in order

- **Keep asking** with `Enter`. The next card joins the one above, and its height follows the answer.
- **Branch** by asking something else from the same card. `←` and `→` switch between the branches, and
  the others wait beside the thread as titles.
- **Transform** (`Ctrl+T`) rewrites a passage in place: simpler, shorter, as a list, or however you ask.
- **Guidance marks**, the dashed outlines, point at a few passages worth a closer look: where the answer
  stops short (_Explore_), or where it opens onto something outside the topic (_Delta_).
- **Zoom out** to see the whole conversation as a tree. Every step has a key; press `?` to see them.

## Prefer a plain chat?

![The chat view: an answer about hash tables with an inline expansion open in the middle of a
sentence, and a guidance mark on "hash function" asking "What makes a hash function
good?"](docs/screenshots/chat.png)

Turn it on in Settings → General. There, expansions open inside the sentence as frames you can fold.

## Look things up over any app

![The look-up popup with a paragraph about photosynthesis as context and an answer about how
its two stages connect](docs/screenshots/lookup.png)

Also in Settings → General: `Ctrl+Shift+D` opens an always-on-top popup over whatever you are reading. It can take the
clipboard or a screen capture (read locally with OCR) as context, and any look-up continues in
the full chat.

## And also

- **It learns how you learn.** A background pass turns your conversations into private markdown
  notes about what you know and how you like to be taught, and every answer reads them. You can
  browse and edit the notes on the Memory page, and what you correct or delete there stays that way.
- **Your own materials.** Drag notes, slides or PDFs onto a canvas or the chat box, and that
  conversation reads them (read-only) and cites the file and page. Paste a screenshot, and it goes
  with your question.
- **Links, read.** Paste a link into a question and the answer reads the page (or the PDF) and can
  follow its links. It can search the web through Exa with any model (or through Claude Code
  by itself), and it never opens an address that nobody gave it and no search turned up.
- **Any model.** OpenAI, Anthropic, Google, OpenRouter, Mistral, Groq, DeepSeek, xAI, Together, Ollama,
  LM Studio, any OpenAI-compatible endpoint, or your Claude Code login. Before you set one up, a demo
  model answers with a few fixed texts, so you can try the app right away.
- **Private by default.** Conversations and notes live on your disk, API keys are encrypted with
  the OS keychain, and there is no account or telemetry. About once a day the app looks on GitHub for
  a newer version and says so in the sidebar; Settings → About switches that off.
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
The essays that set the app's direction are in [`docs/directions/`](docs/directions).

## License

MIT — see [LICENSE.md](LICENSE.md).
