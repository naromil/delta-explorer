# Delta Explorer

A monorepo (npm workspaces) holding two products and the code they share:

| Workspace          | Path             | What it is                                                            |
| ------------------ | ---------------- | --------------------------------------------------------------------- |
| `delta-explorer`   | `apps/desktop`   | Electron desktop app — the main subject of this file                  |
| `@delta/extension` | `apps/extension` | Firefox + Chrome MV3 extension; guide: `apps/extension/AGENTS.md`     |
| `@delta/core`      | `packages/core`  | Pure TypeScript both apps import: canvas model, rich text, prompts, … |
| `@delta/ui`        | `packages/ui`    | React UI both apps render: the canvas, markdown answers, expanding    |

The desktop app is an Electron app (BYOK) with a ChatGPT-like chat UI (React 19), an infinite
canvas of answer cards (the linear canvas: a thread read down the middle, branches and expansions
beside it, a tree view zoomed out), and an always-on-top lookup popup that performs OCR on screen
captures via global hotkey. Targets Linux (X11 + KDE Wayland first-class), macOS/Windows secondary.

**Paths in the rest of this file are relative to `apps/desktop`**, except `shared/<module>` for
the modules listed under "Shared", which live in `packages/core/src/<module>.ts` and are imported
as `@delta/core/<module>`, and `ui/<path>`, which lives in `packages/ui/src/<path>` (see "Shared UI"). Only `models.ts`, `model-catalog.ts`, `model-picker.ts` and `kb.ts`
are still desktop files under `apps/desktop/src/shared/`.

## Commands

Run from the repository root:

- `npm run dev` — Launch the desktop app with HMR (electron-vite)
- `npm run dev:extension` — Rebuild the extension into `apps/extension/dist/dev/{firefox,chrome}` on every change; the loaded extension reloads itself
- `npm run typecheck` — `tsc --noEmit` in every workspace (desktop node: `src/main/**`, `src/preload/**`; web: `src/renderer/src/**`; core: `src/**`)
- `npm run lint` — ESLint over the repo (Prettier-compatible config; `format:check` verifies formatting)
- `npm run test` — Vitest in every workspace (`packages/core/tests/**`, `packages/ui/tests/**`; `apps/desktop/tests/**`, unit tests + acceptance gates)
- `npm run verify` — typecheck + lint + test + `prettier --check` + extension build
- `npm run build` — Typecheck then `electron-vite build` (desktop); `npm run build:extension` bundles the extension
- `npm run format` — Prettier write across the repo

A single workspace: `npm run <script> -w apps/desktop` (or `-w packages/core`, `-w packages/ui`). The acceptance
gates (`tools/acceptance/run-gate.mjs`) read paths relative to the working directory, so run
them from `apps/desktop`.

**Always run `npm run typecheck && npm run lint` after changing `.ts`/`.tsx`.**
The build will fail on typecheck errors, so fix them before committing.

## Critical rules

- Don't import Electron main APIs into the renderer; use the preload bridge.
- Don't bypass `registerHotkey` for global shortcuts — the portal path won't fire on Wayland.
- Don't commit secrets. API keys live only in `{userData}/config/providers.json`, sealed with
  `safeStorage` (`services/secret-store.ts`). Never send a stored key to the renderer.
- Every `BrowserWindow` is `sandbox: true` and must call `guardWindowNavigation` (`window-guards.ts`)
  so no remote page can load next to the preload bridge. The preload exposes only `window.api`.
- No native (node-gyp) addons in the main process. Electron 39 runs a V8 sandbox, so any addon built
  against the host Node ABI aborts the process on first use (`v8_ArrayBuffer_NewBackingStore` →
  SIGSEGV → a multi-GB systemd-coredump that fills the disk). `dbus-next`'s optional `usocket` is
  pruned by `scripts/strip-usocket.mjs` in `postinstall` for exactly this reason; if a dependency
  needs native code, rebuild it for Electron or pick a pure-JS alternative.
- Use custom scrollbars everywhere — never the native OS scrollbar. Style `::-webkit-scrollbar` on scrollable elements.
- Store all AI-facing prompt strings as exported constants in `packages/core/src/prompts.ts`. Never inline a prompt in a handler or component.
  (The extension keeps its browser-specific wording in `apps/extension/src/shared/prompts.js`, which re-exports the rest from core.)
- `@delta/core` stays pure: no Electron, Node, DOM or `browser.*` APIs, and no imports from an app.
  Both apps compile its TypeScript sources directly (`exports: ./* → ./src/*.ts`), so there is no
  build step for it. A change there ships in both apps: run the desktop tests and
  `npm run build:extension`, and keep the extension's callers working (see its `AGENTS.md`).
- Keep `@delta/core` a **devDependency** of the desktop. electron-vite externalizes `dependencies`
  from the main bundle, which would leave a `require('@delta/core/…')` of a `.ts` file at runtime.
- Workspaces hoist `node_modules` to the root. `electron` is pinned to an exact version because
  electron-builder cannot read a version range from a hoisted install, and `electron-builder.yml`
  takes `tessdata` from `../../node_modules`.
- When architecture changes, update this file.

## Detailed guidelines

### Architecture & Module Map

#### High-level call chain

```
Renderer (React 19) → Preload (contextBridge) → Main process (Node)
├── App.tsx / LookupApp.tsx ├── index.ts Streaming IPC (chat-send/chat-expand/chat-cancel)
├── useChatStreaming hook │ + lookup-trigger-grow, lookup-transfer
├── Conversation/Turn/Markdown/ExpansionFrame  ├── provider.ts AI dispatch (callProviderStream)
└── window.api.chatSend / chatExpand / lookup* ├── config.ts Persistence, hotkey, Wayland
├── lookup/ OCR → popup
└── services/ Wayland D-Bus portals
```

#### IPC channels

| Channel                                   | Direction       | Purpose                                                                                            |
| ----------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| `chat-send`                               | Renderer → Main | Send a streaming chat message (role payload discriminates 'chat' vs 'lookup')                      |
| `chat-chunk`                              | Main → Renderer | Batched `delta` for a chat-send request (keyed by `requestId`); final text is in response          |
| `chat-response`                           | Main → Renderer | Final response for a chat-send (`cancelled: true` + partial text after stop)                       |
| `chat-error`                              | Main → Renderer | Error for a chat-send                                                                              |
| `chat-cancel`                             | Renderer → Main | Abort an in-flight `chat-send`/`chat-expand` by `requestId`                                        |
| `chat-image-support`                      | Renderer → Main | Whether the assistant's model reads images (`yes` / `no` / `unknown`); the composer asks on attach |
| `chat-expand`                             | Renderer → Main | Request an inline word-expansion stream                                                            |
| `chat-expand-chunk`                       | Main → Renderer | Expand chunks (`done`; `cancelled: true` + partial text after stop)                                |
| `chat-replace-conversation`               | Main → Renderer | Hydrate transferred state + id/title/createdAt into the chat window                                |
| `lookup-trigger-grow`                     | Lookup → Main   | On first ask, signal main to animate window growth                                                 |
| `lookup-transfer`                         | Lookup → Main   | Send `{state, conversationId?}` to chat; main transforms context, persists                         |
| `ai-error`                                | Main → Lookup   | Capture or OCR error message (sent from lookup.ts & window.ts)                                     |
| `lookup-context`                          | Main → Lookup   | OCR context state (`{status, text, hint}`)                                                         |
| `lookup-grow`                             | Main → Lookup   | (`width, height`) signal grow animation on the renderer side                                       |
| `lookup-paste-text`                       | Lookup → Main   | Pasted text replaces OCR context                                                                   |
| `lookup-paste-image`                      | Lookup → Main   | Pasted image → OCR → context                                                                       |
| `lookup-ocr-image`                        | Lookup → Main   | Invoke OCR on an image (returns `{text, error?}`)                                                  |
| `lookup-input-changed`                    | Lookup → Main   | Whether Ask field has text (guards blur-to-close)                                                  |
| `lookup-close`                            | Lookup → Main   | Close the lookup window                                                                            |
| `lookup-ready`                            | Lookup → Main   | Listener-ready handshake; main replays `pendingState` via `lookup-context`                         |
| `load-model-config` / `save-model-config` | Renderer ↔ Main | Model config CRUD (migrated + validated in main)                                                   |
| `load-model-catalog`                      | Renderer ↔ Main | models.dev catalog (`force` arg refreshes; cached 24h, offline fallback)                           |
| `available-update`                        | Renderer → Main | A version newer than this app, or `null`; asks GitHub once a day, never while switched off         |
| `load-settings` / `save-settings`         | Renderer ↔ Main | Settings; save takes a partial patch, binds a new hotkey first (`SaveSettingsResult`)              |
| `conversation-save` / `-load` / `-delete` | Renderer → Main | Conversation CRUD to `{userData}/conversations/` (atomic writes)                                   |
| `conversation-list`                       | Renderer → Main | List conversations of every type (metadata sorted by updatedAt desc)                               |
| `conversation-list-changed`               | Main → Renderer | A conversation was saved or deleted (`onConversationListChanged`); the sidebar's recents refresh   |
| `conversation-search`                     | Renderer → Main | Search every type's titles/content; results extend meta with `matchedIn`/`snippet`                 |
| `conversation-open`                       | Both            | Any window asks main to open `{id, source}`; main raises a live popup or tells the main window     |
| `conversation-list-unfed` / `-kb-fed`     | Renderer → Main | KB model integration: list unfed; mark fed                                                         |
| `conversation-export`                     | Renderer → Main | Save a conversation as markdown (`{ok,path}` or `{ok:false,error}`; cancel is `'Canceled.'`)       |
| `conversation-copy`                       | Renderer → Main | The conversation as markdown on the clipboard, as Export writes it (`{ok}` or `{ok:false,error}`)  |
| `chat-card`                               | Main → Renderer | A card the model added through a canvas tool during a canvas `chat-send` or `chat-expand`          |
| `chat-activity`                           | Main → Renderer | A tool call began during a `chat-send`/`chat-expand` (`{requestId, label}`); shown until text      |
| `conversation-generate-title`             | Renderer → Main | A model-written title from the first message (`string` or `null`, never throws)                    |
| `chat-guidance`                           | Renderer → Main | Pass after the answer ending `messages`: `{ title?, proposals }`; may start the notes pass (T91)   |
| `chat-answer-title`                       | Renderer → Main | A ~10-word title of one answer on its own (#156, #157); `''` on failure                            |
| `chat-transform`                          | Renderer → Main | Transform (T90): a passage of the answer ending `messages` rewritten (`{ok,text}`, `''` = removed) |
| `chat-transform-card`                     | Main → Renderer | A card a Transform added beside its board card (T121), `{requestId, card}`                         |
| `belief-feedback`                         | Renderer → Main | Expand/Silence on a Delta mark that named a belief: a dated line in that note (`false` when off)   |

| `materials-drop` | Renderer → Main | A file or folder dropped on a canvas or the chat box: main grants it an id in `config/materials.json` and returns `{ id, name, kind }`, with the `text` of a short plain text file (path from the preload's `webUtils.getPathForFile`; T77, T147) |
| `materials-render` / `-render-ready` / `-render-result` | Main ↔ render window | A PDF or image to draw, the hidden window's ready handshake, and its pages (JPEG + text) |
| `kb-analyze` / `kb-reanalyze` | Renderer → Main | Manual curator passes: the dream now over unfed conversations / the last N read whole |
| `kb-get-status` / `kb-status` | Renderer ↔ Main | Automatic learning status: invoke a snapshot; main pushes every change |
| `memory-list` / `-read` / `-write` / `-remove` / `-open-folder` | Renderer → Main | The Knowledge view's browser over the document base (`{ok, …}` or `{ok:false,error}`) |
| `memory-updated` | Main → Renderer | The document base changed (any writer); every window shows a transient indicator |

#### Module map

##### Shared (`packages/core/src/`, imported as `@delta/core/<module>`)

| Module                                   | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages.ts`                            | `ImageInput`, `ProviderMessage`: the request shape every provider receives (re-exported by the desktop `models.ts`)                                                                                                                                                                                                                                                                                                                                                       |
| `conversation.ts`                        | `ConversationRecord` (chat, lookup, canvas union), `ConversationState` / `Turn` (markdown `content` + offset-anchored `expansions`), `ConversationMeta`, `linearStateOf`, `linearRecordOf`, `persistableTurns`, `serializeForChat`, `buildConversationTitle`, `migrateConversationRecord`                                                                                                                                                                                 |
| `context-budget.ts`                      | Pure token budgeting: `estimateTokens` (4 chars/token), `budgetFor` (85% of the window minus the output reserve), `trimMessages` (drops oldest non-system messages, never the last)                                                                                                                                                                                                                                                                                       |
| `rich-text.ts`                           | Pure rich-text model: `ExpansionNode`, `validateInsertion` / `insertExpansion(InTurns)` / `updateExpansion` / `setExpansionFolded` / `findExpansionIn*` / `maxExpansionId`, `flattenMarkdown`, highlights (`TextHighlight`, `toggleHighlightInTurns`, `highlightedPassages`), legacy `migrateLegacySegments`                                                                                                                                                              |
| `expand-prompt.ts`                       | `buildExpandRequest(state, turn, parentId, range, role, prompt?, attachments?)` — a follow-up's messages at that turn, ancestor chain, instruction; `buildExpandMessages` assembles the branch                                                                                                                                                                                                                                                                            |
| `expansion-terms.ts`                     | Terms expanded before: `expansionTermKey` (one spelling per term, passages excluded), `expansionTermLabel` (same, case kept), `expansionsOfTerm`, `earlierExpansionOfTerm` (same conversation, not the frame's own range)                                                                                                                                                                                                                                                 |
| `expansion-map.ts`                       | Every expanded term across conversations: `buildExpansionMap` (counts, places, `ledTo`/`cameFrom` from nesting, repeats first), `filterExpansionMap`                                                                                                                                                                                                                                                                                                                      |
| `attachments.ts`                         | `ImageAttachment`, per-message/size limits, `isImageInput` / `isImageAttachment` validation, `scaledImageSize`                                                                                                                                                                                                                                                                                                                                                            |
| `canvas.ts`                              | Pure canvas model: card types (incl. the extension's `page`; `layout.webChat` binds the extension's web chat canvas), rectangles, widths (`CARD_WIDTHS`), fitted heights (`fitCardToAnswer`), session walks (notes pass a walk on to their card) (`turnsThroughCard`), `linkPath`, viewport math, `normalizeCanvasLayout`                                                                                                                                                 |
| `canvas-selection.ts`                    | What a selection covers: `marqueeHits`, `movingForSelection` (frames bring contents, cards bring what is joined), `sessionAncestorIds`, `cardAtPoint`, `selectionMarkdown`, `sourceExcerpts`                                                                                                                                                                                                                                                                              |
| `canvas-arrange.ts`                      | `duplicateSelection`: copies of cards and frames beside the originals, clear of everything; and for the free board `alignSelection`, `distributeSelection` and the blocks tidying builds on                                                                                                                                                                                                                                                                               |
| `canvas-tidy.ts`, `canvas-straighten.ts` | The free board's Tidy up: `tidySelection` lays families of cards out as trees, `straightenBlocks` lines joined cards up                                                                                                                                                                                                                                                                                                                                                   |
| `canvas-board.ts`                        | Moving a canvas between its boards (T100): `toLinearBoard` (keeps the free `places`), `toFreeBoard` (puts them back)                                                                                                                                                                                                                                                                                                                                                      |
| `canvas-history.ts`                      | Undo as patches: `diffCanvas`, `applyCanvasPatch` (leaves what the patch did not touch, refuses a turn that moved on)                                                                                                                                                                                                                                                                                                                                                     |
| `canvas-spawn.ts`                        | Cards the model adds through the canvas tools: `soundSpawn` (distrusts the tool input), `spawnRect` (by role: left, right or below the answer), `settleSpawns` (tidies untouched agent cards round the answer)                                                                                                                                                                                                                                                            |
| `visual-answer.ts`                       | Expansions whose answer is a visual: `isVisualAnswer` (one diagram block, at most a caption), `visualExpansionIds`, `isVisualLanguage`                                                                                                                                                                                                                                                                                                                                    |
| `answer-length.ts`                       | Length presets (T86): `AnswerLength`, `answerLengthFromKey` (Alt+1–3, Alt+0 none), `withAnswerLength` (the instruction on the message being answered only), `soundTurnAnswerLengths`; the texts are `ANSWER_LENGTH_PRESETS` in `prompts.ts`                                                                                                                                                                                                                               |
| `card-words.ts`                          | The words a card on the free board holds (T149): `estimateWords`, `answerRoom` (its width and `drawnHeight`), `besidePictures` (less the row of pictures), `withCardWords` (stated on the message being answered only)                                                                                                                                                                                                                                                    |
| `main-thread.ts`                         | The main thread (_Convenient Interaction of Canvas_): `canvasChildren` (successors in the user's order, the newest one, side cards), `mainThread` (up to the start, then the switched-on branch per fork; `chosenSuccessor` skips the model's explorations until switched on), `choicesThrough`, `forkOf`, `isSideCard`, `upstreamOf`, `threadThrough`                                                                                                                    |
| `linear-canvas.ts`                       | The linear canvas (T89): `linearLayout` (one centred column for the thread, branches and expansions as titles beside it at their term's height, an expansion read lying over its host as a new layer, the layers behind kept whole where they stood with `behind` set, titles opened in place, the draft, `square` corners at joins, a connector per fork in `forks`), `expansionSide`, `movedBeside` / `besideStep` / `besideMoveAt` (T97), `canvasTree` (the tree view) |
| `canvas-outline.ts`                      | The canvas as a list: `canvasOutline`, `searchCanvasOutline`                                                                                                                                                                                                                                                                                                                                                                                                              |
| `canvas-context.ts`                      | What links send: `sessionContextLinks`, `contextExcerpts` (limits, shared history once, quoted passages), `requestContext`                                                                                                                                                                                                                                                                                                                                                |
| `canvas-request.ts`                      | What a card sends: `messageCardRequest` (session, sources, links, fit) and `expansionCardRequest` (a page's terms get the page as context)                                                                                                                                                                                                                                                                                                                                |
| `beliefs.ts`                             | Belief notes (#129): `parseBeliefNote` (the format `BELIEF_NOTE_FORMAT` teaches), `matchBeliefs` by subject, `beliefExcerpts` (token budget), `resolveProposalBeliefs`, `quoteIsTheirs`, `appendBeliefFeedback`                                                                                                                                                                                                                                                           |
| `guidance.ts`                            | Guidance marks: `parseGuidanceReply`, `locateQuote`, `placeGuidanceMarks` (anchorable, clear of expansions), `soundTurnMarks`, `setGuidanceInTurns` (marks + title) / `setGuidanceStatusInTurns`, `guidanceOutcomes` for the curator                                                                                                                                                                                                                                      |
| `words.ts`                               | `readerWordCount`: words as a reader counts them, Chinese/Japanese by two characters a word (guidance quote cap, `isTermSelection`); `FULL_WIDTH_SENTENCE_END`                                                                                                                                                                                                                                                                                                            |
| `note-replies.ts`                        | Notes on highlights and the dream's replies (T122): `NoteReply`, `noteId` (FNV, the same in main and renderer), `soundNoteReplies`, `sortNoteReplies`, `withNoteReply`, `markNoteRepliesSeen`                                                                                                                                                                                                                                                                             |
| `memory-notes.ts`                        | Notes and corrections between two dreams (T91): `withInboxNote`, `waitingNotes` (what answers are given of the inbox), `soundNote`, `correctionOf`, `correctionsMaterial`, `localDate`                                                                                                                                                                                                                                                                                    |
| `transform.ts`                           | Transform (T90): `transformInTurns` (splice; expansions and marks inside go, highlights are cut, what follows shifts; a `TransformRecord`), `undoTransformInTurns` / `redoTransformInTurns`, `transformLosses`, `transformRequest`, `parseTransformReply`, `soundTurnTransforms`, `transformNotesIn`                                                                                                                                                                      |
| `dream-material.ts`                      | What the dream reads (T91): `buildConversationMaterial` (threads, expansions, highlights, marks, with a key per item so `reviewed` ones are left out; the app brings the `hash`, the extension also `about` and `notes`), `MATERIAL_SEPARATOR`                                                                                                                                                                                                                            |
| `dream-schedule.ts`                      | When the dream runs, in both apps: `nextDreamAt`, `dreamCheckDelayMs`, `packDreamBatches`, `autoRetryDelayMs` and the intervals                                                                                                                                                                                                                                                                                                                                           |
| `prompts.ts`                             | All LLM-facing prompt/instruction strings: system prompts, context template, lookup default, expand instructions                                                                                                                                                                                                                                                                                                                                                          |

##### Shared UI (`packages/ui/src/`, imported as `@delta/ui/…`)

React components and hooks that both apps render. Entry points: `@delta/ui/canvas` (`CanvasView`,
`useCanvas`), `@delta/ui/conversation` (`Markdown`, `ExpansionFrame`, `ContextMenu`, `ExpandPrompt`,
`ExpandSelectionBar`, `useExpansionContextMenu`, `useImageAttachments`), `@delta/ui/host`,
`@delta/ui/lib/<module>` and `@delta/ui/styles/<file>.css`. The stylesheets read the app's `:root`
tokens; the desktop `@import`s them from `assets/base.css`, in the order they always had.

- **The UI never touches `window.api`.** Everything it needs from the app goes through `UiHost`
  (`ui/host.ts`): conversation list/load/save/delete/export/open, image support, and streams
  (`send`, `expand`, `cancel`, `subscribe`) keyed by a `requestId` the UI chooses. The app wraps
  its tree in `UiHostProvider`; the desktop's host is `desktop-host.ts` (IPC, mounted in `Root.tsx`).
- The extension renders the same canvas: `apps/extension/canvas/canvas.jsx` mounts `CanvasView` with its
  own host (`src/ui/ui-host.js`, Ports), which also reports Ctrl+E through `onExpandShortcut` because
  Firefox takes the key as a command. `CanvasView`'s optional props (`toolbarExtras`, `historyExtras`,
  `onEscapeIdle`, an optional `onOpenSearch`) and `useCanvas`'s `startFromPage`/`addPage` exist for it;
  `focusExpansion` is the desktop's (Explored opens a term at its card).
  Test a change here in both apps (see `apps/extension/AGENTS.md` for driving Firefox).
- The canvas has its own guide, `packages/ui/AGENTS.md`: its files, what to touch when, and its conventions.
- `@delta/ui` follows `@delta/core`'s rules: no Electron or `browser.*` APIs, no imports from an app,
  sources compiled by each app (no build step), and a **devDependency** of the desktop. Its tests are
  `packages/ui/tests`.

##### Main process (`src/main/`)

| Module              | Path                          | Role                                                                                                                                                                                                                                                               |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App lifecycle       | `index.ts`                    | Main window, tray, streaming IPC (chat-send/expand/cancel), lookup transfer, conversation IPC                                                                                                                                                                      |
| Conversation store  | `conversations.ts`            | CRUD on `{userData}/conversations/{id}.json` + `{id}.meta.json` sidecars; per-id write chain (`saveConversation`, `mutateConversation`); title+content search, KB-fed mark                                                                                         |
| Image support       | `image-support.ts`            | `modelImageSupport(role)` (catalog modalities, fail-open) + `fitImagesToSupport` (refuse current, drop history images)                                                                                                                                             |
| Conversation title  | `conversation-title.ts`       | `generateConversationTitle`: names a conversation from its first message with the assistant's model, no tools, `null` on any failure                                                                                                                               |
| Belief notes        | `beliefs.ts`                  | `beliefsForGuidance` (reads `beliefs/`, keeps quotes found in the cited conversation, budget) + `recordBeliefFeedback` (dated line on Expand/Silence); both honour `beliefNotes`                                                                                   |
| Guidance pass       | `guidance.ts`                 | `generateGuidance`: after an answer, the assistant's model without tools proposes passages to mark; reads the auto-loaded notes and what the answer read (`answer-reading.ts`), honours `guidanceMarks`, never throws                                              |
| Transform           | `transform.ts`                | `generateTransform`: the assistant's model, with the auto-loaded notes and the answer's tools (notes, cards; T121), rewrites a passage by the user's instruction; `{ ok: false, error }` on any failure                                                            |
| Conversation export | `conversation-export.ts`      | `renderConversationMarkdown` (expansions quoted inline) + `exportConversationToFile` (save dialog, atomic write)                                                                                                                                                   |
| Memory store        | `memory/store.ts`             | Shell-like ops confined to `{userData}/memories/` (`listMemories`, `readMemory`, `readAutoLoadedMemories`, `grepMemories`, `writeMemory`, `editMemory`, `moveMemory`, `removeMemory`)                                                                              |
| Memory tools        | `memory/tools.ts`             | `memory_*` AI SDK tools + `memoryAgentFor(mode)` (`answer` reads only, `notes`, `curator`; catalog gate, fail-open) + `memory-updated` broadcast                                                                                                                   |
| Notes pass          | `memory/notes.ts`             | `keepNote(note)`: the line the pass after an answer wrote goes to the inbox, no request; `takeNotes(request, reply)`: when the user asked to have something remembered, corrected or forgotten, a pass with the memory tools, one at a time (T91)                  |
| Request log         | `request-log.ts`              | `logRequest`: one JSON line per model call (kind, provider, model, step, input/cached/output tokens) in `{userData}/logs/requests.jsonl` (T91)                                                                                                                     |
| Memory browser IPC  | `memory/handlers.ts`          | `memory-*` handlers for the Knowledge view: list, read, write, remove and open the folder, through the store's path rules                                                                                                                                          |
| Window state        | `window-state.ts`             | `loadWindowState` / `trackWindowState`: the main window's size, position and maximized flag in `config/window-state.json`; `fitWindowState` distrusts it                                                                                                           |
| Materials store     | `materials/store.ts`          | Read-only ops confined to the dropped files and folders, each a top-level entry (`listMaterials`, `findMaterials`, `readMaterial` paged by line, `countMaterial`, `grepMaterials` with a scan budget, `readViewableMaterial`); hidden entries and symlinks are out |
| Materials tools     | `materials/tools.ts`          | `materials_*` AI SDK tools (ls, find, cat, wc, grep, view) + `withMaterials(agent, imageSupport, ids)`, which adds them and the dropped items' top levels to the assistant's `AgentTools`                                                                          |
| Materials renderer  | `materials/render.ts`         | `renderMaterial`: hidden sandboxed window (`?role=render`) that turns PDF pages and images into JPEGs plus page text; job types in `shared/materials-render.ts`                                                                                                    |
| Web fetch           | `web/fetch.ts`                | `fetchWebPage`: http(s) only, no credentials, every hop (redirects by hand) refused when its host resolves to this machine or the local network; size and time limits; `decodeText` by declared charset                                                            |
| Web addresses       | `web/urls.ts`                 | `AllowedWebUrls`: the addresses a request may open, those written in its messages plus the links of pages read (matched without scheme/fragment)                                                                                                                   |
| Web tool            | `web/tools.ts`                | `web_fetch` (url, part), `web_search` (query; `web/search.ts`, Exa) + `withWeb(agent, imageSupport, messages, searchConfig)`: HTML → markdown in the render window, read in parts; PDFs and images through `renderMaterial`                                        |
| Path confinement    | `services/confined-path.ts`   | `confinePath`: resolves a model-written path below a root, refusing absolute paths, `..` and symlinks (memory and materials stores)                                                                                                                                |
| Context budget      | `context-budget.ts`           | `applyContextBudget(messages, role)`: trims sends to the cached model's window; fail-open on any missing input                                                                                                                                                     |
| Streaming helpers   | `streaming.ts`                | IPC payload validation, `withInstructions`, `createChunkBatcher` (32 ms token deltas)                                                                                                                                                                              |
| Tool activity       | `tool-activity.ts`            | `toolActivityLabel` (a human line per tool call, input distrusted) + `withToolActivity`, which wraps every tool's `execute` to report it                                                                                                                           |
| Window guards       | `window-guards.ts`            | `guardWindowNavigation`: deny window.open / navigation, hand http(s) links to the browser                                                                                                                                                                          |
| Edit menu           | `edit-menu.ts`                | `installEditMenu`: native Cut/Copy/Paste/Select All + spelling suggestions for right clicks in text fields the renderer leaves alone                                                                                                                               |
| Secret store        | `services/secret-store.ts`    | `sealSecret` / `openSecret` for API keys (`safeStorage`, `enc:v1:` prefix, plaintext fallback)                                                                                                                                                                     |
| Lookup transfer     | `transfer.ts`                 | `prepareTransferredState`: finalizes in-flight frames + folds screen context into a user turn                                                                                                                                                                      |
| Main window ref     | `main-window.ts`              | Module-scoped getter/setter for BrowserWindow ref; `clearMainWindow()` on `closed` (used by transfer)                                                                                                                                                              |
| Config              | `config.ts`                   | Settings/config I/O (atomic), hotkey registry (register-first save, startup fallback), Wayland                                                                                                                                                                     |
| Atomic writes       | `services/atomic-file.ts`     | Temp-file + rename writes (`writeFileAtomic[Sync]`) for config, KB and conversation files                                                                                                                                                                          |
| Provider dispatch   | `provider.ts`                 | `callProvider` + `callProviderStream(…, signal?)` (resolves role → connection → backend)                                                                                                                                                                           |
| Demo model          | `demo-model.ts`               | `demoFetch(kind)`: the fixed replies that stand in for a model while there is no connection (T151), one per `RequestKind`; `isDemoAnswer`                                                                                                                          |
| Claude Code         | `services/claude-code.ts`     | The `claude-code` provider: spawns `claude -p` (stream-json, no own tools/settings, temp cwd), transcript prompt, memory tools over MCP, `probeClaudeCode` for Test                                                                                                |
| Memory over MCP     | `memory/mcp-server.ts`        | `startMemoryMcpServer(tools)`: per-request loopback JSON-RPC MCP endpoint (token-gated) serving a `ToolSet` to a CLI provider                                                                                                                                      |
| Model re-exports    | `models/registries.ts`        | Re-exports shared types/registries so main imports stay stable without crossing renderer boundary                                                                                                                                                                  |
| Config schema       | `models/config-schema.ts`     | Zod schema, v1→v3 migrations, repair of dangling roles/unknown providers                                                                                                                                                                                           |
| Model catalog       | `services/model-catalog.ts`   | models.dev fetch + 24h disk cache (`{userData}/cache/models-dev.json`) + `load-model-catalog` IPC                                                                                                                                                                  |
| Update check        | `services/update-check.ts`    | `availableUpdate()`: the newest GitHub release with an installer for this system (`shared/app-update.ts`), 24 h in `{userData}/cache/latest-release.json`; only tells, never downloads                                                                             |
| KB handlers         | `kb/handlers.ts`              | `kb-*` handlers: status and manual curator passes                                                                                                                                                                                                                  |
| KB scheduler        | `kb/maintenance.ts`           | The dream: about daily, quiet-wait, backlog, backoff, single-flight queue, `kb-status` push                                                                                                                                                                        |
| KB run pipeline     | `kb/run.ts`                   | `runKbAnalysis(metas, { markFed, signal, maxPasses })` — curates what is new, several per pass                                                                                                                                                                     |
| KB pacing policy    | core `dream-schedule.ts`      | Pure timing/batch decisions (`nextDreamAt`, check delay, `packDreamBatches`, retry backoff)                                                                                                                                                                        |
| KB store            | `kb/store.ts`                 | `state.json` I/O (atomic): pacing and last error                                                                                                                                                                                                                   |
| Lookup orchestrator | `lookup/lookup.ts`            | Hotkey entry point (capture + OCR + create popup)                                                                                                                                                                                                                  |
| Lookup popup window | `lookup/window.ts`            | BrowserWindow + grow animation + `lookup-ocr-image` handler (registered once); owns `lookupSessions`                                                                                                                                                               |
| Capture + OCR       | `lookup/capture.ts`           | Screen capture + tesseract.js worker (bundled `eng` traineddata, never downloaded)                                                                                                                                                                                 |
| Handlers            | `lookup/handlers.ts`          | Paste-text and paste-image handlers only (Ask/Expand moved to streaming IPC)                                                                                                                                                                                       |
| Session state       | `lookup/state.ts`             | LookupSession interface + helpers (sendToSession, notifySessionState, isSessionAlive)                                                                                                                                                                              |
| Wayland shortcut    | `services/global-shortcut.ts` | XDG GlobalShortcuts portal                                                                                                                                                                                                                                         |
| KDE screenshot      | `services/screen-capture.ts`  | Screenshot portal (silent)                                                                                                                                                                                                                                         |

##### Renderer (`src/renderer/src/`)

| Module            | Path                                                                                                                                            | Role                                                                                                                                                                                                                                                             |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry point       | `main.tsx`, `app-entry.tsx`                                                                                                                     | `main.tsx` starts the materials renderer in the hidden render window, otherwise loads `app-entry.tsx` (createRoot, CSS, Root)                                                                                                                                    |
| Materials render  | `materials-render.ts`                                                                                                                           | Runs in the render window: pdfjs (legacy build) page → canvas → JPEG + text layer; images via `fileToImageAttachment`                                                                                                                                            |
| Web page markdown | `web-markdown.ts`                                                                                                                               | Runs in the render window: `htmlToMarkdown` reads a fetched page with DOMParser (inert: no scripts, no loads) into markdown with its links, formulas as TeX                                                                                                      |
| Root router       | `Root.tsx`                                                                                                                                      | Routes App (main window) vs LookupApp (popup) by `?role=lookup`                                                                                                                                                                                                  |
| App shell         | `App.tsx`                                                                                                                                       | Sidebar + 7-view routing, global Ctrl+N/Ctrl+K, search modal, composer draft                                                                                                                                                                                     |
| Lookup popup      | `LookupApp.tsx`                                                                                                                                 | Header, context panel, ask input, paste handling, grow transitions                                                                                                                                                                                               |
| Chat hook         | `hooks/useChatStreaming.ts`                                                                                                                     | Owns ConversationState, stop/retry/regenerate/rename, routes requests via `hooks/chat/*`, auto-saves                                                                                                                                                             |
| Chat requests     | `hooks/chat/{requests,persistence,transport}.ts`                                                                                                | Pure request book (pending ids, `activeSendId`, drain helpers), autosave effect, IPC subscriptions + stale-id drops                                                                                                                                              |
| Canvas state      | `ui/canvas/useCanvas.ts` (+ `canvas-state.ts`, `useCanvasLayout.ts`)                                                                            | Open canvas, its streams and autosave; lives in `App` so answers survive a view change; see `packages/ui/AGENTS.md`                                                                                                                                              |
| Canvas view       | `ui/canvas/*`                                                                                                                                   | `CanvasView` (the linear board: reading, follow, composer; `board-model`, `useBoard*`, `useLinearView`, `CanvasChrome` around it), `CanvasCardView`, `CanvasNoteView`, `CanvasDraft`, `CanvasLinks`, `CanvasTreeView`, `CanvasShortcuts`; styles in `canvas.css` |
| Canvas chrome     | `ui/canvas/*`                                                                                                                                   | `CanvasOutline`, `CanvasChrome` (title bar, view bar), `canvas-menus.ts` (right-click lists)                                                                                                                                                                     |
| Canvas input      | `ui/canvas/useCanvasKeyboard.ts`                                                                                                                | Board-wide keys and paste; `handleReadingKey` (↑/↓, ←/→, Shift+←/→, Home/End, PgUp/PgDn)                                                                                                                                                                         |
| Viewport motion   | `ui/lib/viewport-motion.ts`                                                                                                                     | Eases wheel zoom/pan and paints frames directly; React gets the viewport once it rests                                                                                                                                                                           |
| Scroll following  | `ui/lib/stick-to-bottom.ts`                                                                                                                     | Pins chat/popup views to the bottom while a response streams; an upward scroll unpins                                                                                                                                                                            |
| Conversation      | `components/conversation/Conversation.tsx`                                                                                                      | Message list, composer + Stop button (Esc), toolbar (export/delete), context menu                                                                                                                                                                                |
| Turn              | `components/conversation/Turn.tsx`                                                                                                              | Single message (user/assistant) with avatar, markdown body, retry, inline edit-and-resend                                                                                                                                                                        |
| Markdown          | `ui/conversation/Markdown.tsx`                                                                                                                  | remark → mdast → hast → React; block mode for turns, inline mode+`md-*` spans for frames; `data-src` text anchors                                                                                                                                                |
| Markdown core     | `ui/lib/markdown.ts`                                                                                                                            | Pure parse/splice/anchor helpers (`prepareMarkdownTree`, `anchoredRange`, `isAnchoredRange`), math delimiters                                                                                                                                                    |
| Code / math       | `ui/lib/highlight.ts`, `ui/lib/math.ts`                                                                                                         | lowlight → hast (text-preserving) and KaTeX → HTML (`trust: false`)                                                                                                                                                                                              |
| Visuals           | `ui/lib/visuals.ts`, `scene.ts`, `sliders.ts`, `math-expression.ts`, `conversation/VisualBlock.tsx`, `.md-visual*`, `-scene*` in `markdown.css` | Fenced `graph`/`chart`/`trace`/`network`/`flow`/`cycle`/`timeline`/`tree`/`venn`/`matrix`/`scene`/`layout` blocks drawn as visuals; one selection atom each                                                                                                      |
| Image attach      | `ui/lib/image-attachments.ts`, `ui/conversation/useImageAttachments.ts`                                                                         | Decode + scale + re-encode to JPEG; composer add flow (capability check, limits, notices)                                                                                                                                                                        |
| ExpansionFrame    | `ui/conversation/ExpansionFrame.tsx`                                                                                                            | Inline expandable frames, folded pills, nested children                                                                                                                                                                                                          |
| ContextMenu       | `ui/conversation/ContextMenu.tsx`                                                                                                               | Right-click Expand… / Copy / Select All; also the list of answers on one range (`items`)                                                                                                                                                                         |
| ExpandPrompt      | `ui/conversation/ExpandPrompt.tsx`                                                                                                              | The expand field every expand goes through: a typed question, or Enter blank for the plain one                                                                                                                                                                   |
| Selection bar     | `ui/conversation/ExpandSelectionBar.tsx`                                                                                                        | Floats over a selection in an answer: Expand, Transform (answers only), Highlight, Link… (canvas)                                                                                                                                                                |
| Find in chat      | `components/conversation/FindBar.tsx`, `find-text.ts`                                                                                           | Ctrl/Cmd+F bar; matches across text nodes (`findTextMatches`, pure) painted with the CSS Custom Highlight API                                                                                                                                                    |
| Memory browser    | `views/knowledge/MemoryBrowser.tsx`                                                                                                             | The notes as a tree with a rendered viewer, an editor and delete; follows `memory-updated`                                                                                                                                                                       |
| Search            | `components/conversation/ConversationSearch.tsx`                                                                                                | Ctrl/Cmd+K modal: search titles + messages, snippet, load/delete, errors                                                                                                                                                                                         |
| Settings          | `views/settings/Settings.tsx`                                                                                                                   | 3-tab settings orchestrator                                                                                                                                                                                                                                      |
| Memory indicator  | `components/MemoryIndicator.tsx`                                                                                                                | Transient "Memory updated" pill in both windows, driven by `memory-updated`                                                                                                                                                                                      |
| Views             | `views/home/`, `views/knowledge/`, `views/lookup-guide/`                                                                                        | Home (recent conversations), Knowledge (learning status + `MemoryBrowser`), Look-Up Guide (how-to, shortcuts, context mode picker)                                                                                                                               |
| Explored          | `views/explored/ExploredView.tsx`, `load-explored.ts`                                                                                           | Every expanded term across conversations (`buildExpansionMap`); opens a place at the term through the find bar                                                                                                                                                   |

#### What to touch when

| Task                                     | File(s)                                                                                                                                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Share logic with the extension           | `packages/core/src/*` + a one-line re-export in `apps/extension/src/shared/` (pure code only)                                                                                                                                      |
| Add an AI provider                       | `shared/models.ts` (`providerRegistry`) + `provider.ts` (`ROUTES` row) + `CATALOG_PROVIDER_IDS` if models.dev lists it                                                                                                             |
| Change the OCR/capture pipeline          | `lookup/capture.ts`                                                                                                                                                                                                                |
| Change the hotkey response flow          | `lookup/lookup.ts` (`handleHotkeyPressed`)                                                                                                                                                                                         |
| Change the look-up context source        | `lookup/lookup.ts` (`handleHotkeyPressed`) + `config.ts` + `shared/conversation.ts`                                                                                                                                                |
| Reposition / restyle the lookup popup    | `lookup/window.ts` + CSS in `lookup.css`, `LookupApp.tsx`                                                                                                                                                                          |
| Change what an expansion request sends   | `shared/expand-prompt.ts` (`buildExpandRequest`)                                                                                                                                                                                   |
| Change the expand selection bar/keys     | `ui/conversation/useExpansionContextMenu.ts` + `ExpandSelectionBar.tsx`                                                                                                                                                            |
| Change frame actions                     | `ExpansionFrame.tsx` + `useChatStreaming.ts` (`retryExpansion`/`editExpansion`/`dismissExpansion`)                                                                                                                                 |
| Change the expand instruction text       | `shared/prompts.ts` (`buildExpandUserInstruction`, `buildExpandPromptedInstruction`)                                                                                                                                               |
| Change the Expand Prompt UI              | `ui/conversation/ExpandPrompt.tsx`                                                                                                                                                                                                 |
| Change frame fold/unfold behaviour       | `shared/rich-text.ts` (`setExpansionFolded`) + `ExpansionFrame.tsx`                                                                                                                                                                |
| Change the expansion targeting logic     | `ui/conversation/useExpansionContextMenu.ts` (DOM→offset mapping) + `shared/rich-text.ts` (`validateInsertion`)                                                                                                                    |
| Change the expand data model/anchors     | `shared/rich-text.ts` (+ `ui/lib/markdown.ts` splice, `Markdown.tsx` render)                                                                                                                                                       |
| Add / change markdown rendering          | `ui/conversation/Markdown.tsx`, `ui/lib/markdown.ts`, `ui/styles/markdown.css`                                                                                                                                                     |
| Syntax highlighting                      | `ui/lib/highlight.ts` + `hljs-*` rules in `ui/styles/markdown.css` + `--code-*` tokens                                                                                                                                             |
| Math rendering / delimiters              | `ui/lib/markdown.ts` (`parseMarkdown`), `ui/lib/math.ts`, `Markdown.tsx` (`MathFormula`)                                                                                                                                           |
| Light/dark theme or palette              | `config.ts` (`theme`) + light `:root` block in `assets/base.css`                                                                                                                                                                   |
| Image attachments                        | `shared/attachments.ts`, `main/image-support.ts`, `provider.ts` (`toModelMessage`), `Conversation.tsx`                                                                                                                             |
| Persist or load user config/settings     | `config.ts`                                                                                                                                                                                                                        |
| Wayland global-shortcut binding          | `services/global-shortcut.ts`                                                                                                                                                                                                      |
| KDE Wayland silent screenshot            | `services/screen-capture.ts`                                                                                                                                                                                                       |
| Add a new IPC channel                    | preload `index.ts` + `.d.ts`, then main `index.ts`                                                                                                                                                                                 |
| Change the chat streaming hook           | `hooks/useChatStreaming.ts` + `hooks/chat/{requests,persistence,transport}.ts`                                                                                                                                                     |
| Persist or load conversations            | `conversations.ts` (main) + `useChatStreaming.ts` (renderer)                                                                                                                                                                       |
| Add a property only one type uses        | `shared/conversation.ts` (record type, `migrateConversationRecord`) + `hasOwnTypeProperties` in `main/streaming.ts`                                                                                                                |
| Canvas (anything on the board)           | `packages/ui/AGENTS.md` — the canvas guide lists its files                                                                                                                                                                         |
| Conversation history lists               | `ConversationSearch.tsx`, `HomeView.tsx`, `showHistoryMenu` in `CanvasView.tsx`; opening goes through `conversation-open`                                                                                                          |
| Search conversations                     | `conversations.ts` (`searchConversations`) + `ConversationSearch.tsx`                                                                                                                                                              |
| Rename / regenerate a conversation       | `useChatStreaming.ts` (`renameConversation`/`regenerate`) + `Conversation.tsx`, `Turn.tsx`                                                                                                                                         |
| Export a conversation                    | `conversation-export.ts` + `Conversation.tsx` (button states), preload `exportConversation`                                                                                                                                        |
| Trim chats to the model context window   | `shared/context-budget.ts` (pure) + `main/context-budget.ts` (catalog lookup, fail-open)                                                                                                                                           |
| KB view / fed flags                      | `kb/handlers.ts` + `conversations.ts` (`markConversationKbFed`) + `KnowledgeView.tsx`                                                                                                                                              |
| Automatic learning pacing                | `shared/dream-schedule.ts` (pure) + `kb/maintenance.ts` (timers, queue, status)                                                                                                                                                    |
| What the curator is given                | `kb/run.ts` (`runKbAnalysis`) + `shared/dream-material.ts` (material); the extension: `kb.js`                                                                                                                                      |
| Stop/retry generation                    | `useChatStreaming.ts` (`stop`/`retry`) + `Conversation.tsx`, `Turn.tsx`                                                                                                                                                            |
| Edit and resend a user message           | `useChatStreaming.ts` (`editMessage` → `truncateAndResend`) + `Turn.tsx`, `Conversation.tsx`                                                                                                                                       |
| Delete the open conversation             | `useChatStreaming.ts` (`deleteConversation`) + `Conversation.tsx` toolbar                                                                                                                                                          |
| App-wide shortcuts / search modal        | `App.tsx` (Ctrl/Cmd+N, K, `,`, `/` and 1–9; `ConversationSearch` mount), the list in `components/KeyboardShortcuts.tsx`                                                                                                            |
| Change chat auto-scroll                  | `ui/lib/stick-to-bottom.ts`                                                                                                                                                                                                        |
| Renderer chat UI                         | `App.tsx`, `Conversation.tsx`, `Turn.tsx`, `ConversationSearch.tsx`                                                                                                                                                                |
| Agent memory tools / document base       | `memory/store.ts` (ops + confinement), `memory/tools.ts` (tool set), `shared/prompts.ts` (rules)                                                                                                                                   |
| Learning materials tools / folder        | `materials/store.ts` (ops + limits), `materials/tools.ts`, `shared/prompts.ts` (`buildMaterialsPrompt`), `materials/grants.ts`, `core/materials.ts`, drops: `ui/lib/materials-drop.ts`, chips: `ui/conversation/MaterialChips.tsx` |
| How PDFs and images reach the model      | `materials/render.ts` + renderer `materials-render.ts` (drawing), `provider.ts` (`withToolImages`)                                                                                                                                 |
| Reading web pages                        | `web/fetch.ts` (guards), `web/urls.ts` (which addresses), `web/tools.ts`, renderer `web-markdown.ts` (HTML → markdown), `shared/prompts.ts` (`WEB_PROMPT`)                                                                         |
| What the curator saves                   | `shared/prompts.ts` (`KB_MEMORY_SYSTEM_PROMPT`), `kb/run.ts` (`updateMemories`)                                                                                                                                                    |
| What the window shows during tool calls  | `main/tool-activity.ts` (labels), `ui/lib/tool-activity.ts` (state + context), `ToolActivityLine.tsx`                                                                                                                              |
| Memory browser in the Knowledge view     | `MemoryBrowser.tsx`, `memory/handlers.ts`, `memoryFiles` in `memory/store.ts`                                                                                                                                                      |
| What the last review changed             | `kb/run.ts` (the curator's replies), `shared/kb.ts` (`normalizeKbChanges`), `KnowledgeView.tsx`                                                                                                                                    |
| Find in conversation                     | `components/conversation/FindBar.tsx` + `find-text.ts`, `::highlight` rules in `chat.css`                                                                                                                                          |
| Main window size and position            | `main/window-state.ts`, `createWindow` in `index.ts`                                                                                                                                                                               |
| "You expanded this before" in a frame    | `shared/expansion-terms.ts`, `ui/lib/expansion-history.ts`, `hooks/useExpansionHistory.ts`, `ExpansionFrame.tsx`                                                                                                                   |
| The Explored view (every expanded term)  | `shared/expansion-map.ts` (pure), `views/explored/*`, `explored-*` rules in `home.css`                                                                                                                                             |
| Memory updated indicator                 | `components/MemoryIndicator.tsx`, `memory/tools.ts` (`broadcastMemoryUpdated`)                                                                                                                                                     |
| Belief notes (Delta marks on beliefs)    | `shared/beliefs.ts`, `shared/prompts.ts` (`BELIEF_NOTE_FORMAT`, `buildKbMemorySystemPrompt`, `buildGuidanceBeliefsNote`), `main/beliefs.ts`, `memory/tools.ts` (`hideBeliefs`)                                                     |
| Guidance marks (gray areas, conflicts)   | `shared/guidance.ts`, `shared/prompts.ts` (`buildGuidanceInstruction`, `guidanceMarkLimit`), `main/guidance.ts`, `ui/conversation/useGuidanceHover.tsx`, `useChatStreaming.ts` / `useCanvas.ts`                                    |
| Transform (rewrite a selected passage)   | `shared/transform.ts`, `shared/prompts.ts` (`buildTransformInstruction`), `main/transform.ts`, `transformRange` in `ui/lib/markdown.ts`, `useExpansionContextMenu.ts`, `useChatStreaming.ts` / `useCanvas.ts` (`transform`)        |
| Visual blocks (graphs, charts, diagrams) | `shared/prompts.ts` (`VISUAL_BLOCK_SYNTAX`) + `ui/lib/visuals.ts` (keep the two in step) + `VisualBlock.tsx`                                                                                                                       |
| Provider config form                     | `components/settings/models/ModelsTab.tsx` (+ `RoleRow.tsx`, `ConnectionCard.tsx`)                                                                                                                                                 |
| Model picker / catalog                   | `shared/model-catalog.ts` (pure), `services/model-catalog.ts` (fetch+cache)                                                                                                                                                        |
| Change the model-config schema           | `models/config-schema.ts` — add a vN→vN+1 step, bump `MODEL_CONFIG_VERSION`                                                                                                                                                        |

#### Important conventions

- **Provider dispatch lives in `provider.ts`.** `callProviderStream(messages, roleId, signal?)`
  reads the config and selects the backend; everyone else (streaming IPC handlers, lookup) calls
  it via the roleId. Don't duplicate `resolveRole()` + provider branching elsewhere.
- **With no connection at all, the demo model answers** (T151, `usesDemoModel` in `config.ts`): the same
  route with a `fetch` of its own, so streaming, tool steps, marks, titles, Transform and Stop run as with a
  real model, always with the same texts and without the network. It is not a provider: it has no registry
  entry and cannot be chosen, a config with any connection never falls back to it, and Memory Maintenance
  has none, since it writes notes that stay. Every text opens by saying that it is the demo, and the dream
  passes over a conversation whose answers are all its (`hasLearningMaterial`). A new `RequestKind` needs a
  reply in `demoReply`. An empty `--user-data-dir` is therefore enough to try a feature by hand.
- **Every HTTP provider is one OpenAI-compatible route.** A provider is a `providerRegistry` entry
  plus a `ROUTES` row (name + default base URL); there is no per-provider transport, SDK or tool
  wiring. The one exception is `claude-code` (`authShape: 'cli'`, `isCliProvider`): it spawns the
  user's `claude -p` with `--tools ""`, `--setting-sources ""` and `--strict-mcp-config`, since requests
  can carry untrusted screen text. The memory tools reach it over MCP: `memory/mcp-server.ts` serves the
  same `ToolSet` as JSON-RPC on a loopback port with a random bearer token, one server per request,
  and `--allowedTools` names exactly those tools (`mcp__delta-memory__*`, explained to the model by
  `buildMcpToolNamesNote`), with `--max-turns` as the step limit. Only our tool code touches the disk,
  so `store.ts`'s path rules hold. It reads no images (`modelImageSupport`). Google uses `…/v1beta/openai`. Web-search grounding is deliberately absent (reading a page by its address is our own `web_fetch` tool, below): the AI
  SDK only exposes search as provider-specific tools, which would reintroduce the special case. The one
  exception is Claude Code's own WebSearch (T130), given with `--tools WebSearch` wherever `web_fetch`
  is offered (`AgentTools.webSearch`): it is a flag on the CLI, not a second wire format. Search
  apart from the provider (#186) is our own tool, `web_search`, backed by a search service (Exa,
  `web/search.ts`) and set in `ModelConfig.webSearch`, so it reaches every route the same way.
- **The lookup popup is a 420×320 always-on-top frameless `BrowserWindow`** created in
  `lookup/window.ts` via `createLookupSession`. It loads the **same renderer bundle** as the
  main window, with `?role=lookup` query param (see `Root.tsx`). Position is clamped to the
  cursor display's work area; compositor may centre on Wayland (acceptable). On first ask, grows
  to 840×640 via `animateGrowSession` + `lookup-trigger-grow` IPC.
- **There can be multiple lookup sessions.** The global `lookupSessions` array in `lookup/window.ts`
  owns `LookupSession` objects, each holding its window ref, OCR context text, OCR token,
  `grown`, `contextReady`, and `hasText`. Use `isSessionAlive` / `sendToSession` /
  `notifySessionState` rather than touching window refs directly.
- **Lookup blur behaviour:** a window closes on blur only once the user has focused it at least
  once, is not grown, and the Ask field is empty (`!session.hasText`). Once grown, the window stays
  open on blur so the user can keep consulting it while triggering new lookups.
- **Look-Up Context Source `none` is the default.** `handleHotkeyPressed` creates the popup
  without capturing anything and publishes an empty ready state (`applyOcrResult`), so the Ask
  field works immediately. `clipboard` and `fullscreen-ocr` capture and inject as before.
  `serializeForChat` prepends the screen-context preamble only when `state.context` is
  non-empty, so an empty source (or an empty OCR/clipboard result) sends no context message.
  The `summarize` default applies only when a context exists; manual Ctrl+V still fills it.
  Transfer to chat folds any captured context into the first user turn.
- **Lookup context replay (`lookup-ready`).** `LookupApp.tsx` sends `lookup-ready` after its
  `lookup-context` listener is registered; the per-window handler in `lookup/window.ts` re-sends
  `session.pendingState` if OCR finished before the renderer was listening.
- **OCR captures the full screen**, not a cropped region. `captureScreen()` grabs the entire
  display; `runOCR()` processes the whole image. Cursor position may return `(0,0)` on
  Wayland, but full-screen capture + full-image OCR keeps the feature working regardless.
- **Portal code is KDE/Wayland-specific by design.** `isScreenCapturePortalPreferred()` and
  `isKdeWaylandSession()` gate it. Keep `desktopCapturer` as default for
  X11/macOS/Windows and non-KDE Wayland.
- **Linux ships as deb, rpm and pacman packages, plus a portable AppImage fallback.** Packages install
  to `/opt/Delta Explorer` (electron-builder's fixed prefix) with `/usr/bin/delta-explorer` and
  `com.deltaexplorer.desktop`, whose name must match `desktopName` (`syncDesktopName`). The `depends`
  lists in `electron-builder.yml` are ours on purpose, because the defaults break on current distros.
  After changing them, test install, launch, upgrade and removal on a real distro image.
- **Config files** live under `{userData}/config/` (`providers.json`, `settings.json`).
  `settings.json` holds `chatEnabled` and `lookupEnabled` (both default `false`, see below), `hotkey`, `closeToTray`, `lookupContextMode`
  (default `'none'`), `kbAutoMaintain` (default `true`), `guidanceMarks` (default `true`), `beliefNotes` (default `false`), `theme`
  (`dark` / `light` / `system`, default `dark`); `save-settings` merges a **partial** patch over the stored settings
  (`mergeAppSettings`), so a caller sends only the fields it changes.
  Always go through `config.ts` helpers; call `ensureConfigDir()` before writing. Writes use
  `services/atomic-file.ts` (sibling temp file + rename), so a crash can't truncate them.
  `save-settings` normalizes the payload and registers the requested hotkey **before**
  persisting. If registration throws or the desktop keeps the previous binding, it returns
  `{ success: false, error }` and does not write the inactive shortcut. A key that only works
  via the in-app fallback is still saved; success returns `{ success, hotkeyMode }`
  (`'global'` = system-wide, `'local'` = in-app fallback), and a failed write returns
  `{ success: false, error }`. The Settings view has no Save button: it autosaves both files on a
  500 ms debounce (baseline seeded after load, flushed on unmount) and shows a failed save inline.
  The General tab stands in titled groups (`SettingsGroup`); a new setting goes into the group it belongs
  to, the boards' ones by key (`<BoardSettings keys={[…]} />`), whose default is marked in the list from
  `DEFAULT_BOARD_PREFERENCES`, never in the label's words.
- **`providers.json` is never trusted as-is.** `loadModelConfig` runs it through
  `migrateModelConfig` (zod + migrations + repairs) and writes the repaired file back;
  `saveModelConfig` validates before writing and returns `{ ok, error }`. Keys are sealed on
  write and opened on load; the renderer gets `redactModelConfig` output (`hasApiKey`, no key)
  and main restores the stored key via `withStoredApiKey`. An empty
  `connectionId` is normalized to `null` (unassigned) instead of discarding the config. Any
  new schema version needs a step in `MIGRATIONS` in `models/config-schema.ts`.
- **Model lists come from models.dev, not `knownModels`.** `services/model-catalog.ts`
  fetches `https://models.dev/api.json`, keeps only the provider types in
  `CATALOG_PROVIDER_IDS`, caches it for 24h and falls back to the cached copy when offline.
  `knownModels` in `shared/models.ts` is only the offline fallback for the picker;
  `ollama` / `openai-compatible` have no catalog entries and stay free-text.
- **Conversation files** live under `{userData}/conversations/`: `{id}.json` holds the record and
  `{id}.meta.json` holds its `ConversationMeta` (id, title, timestamps, source, `kbFed`,
  `turnCount`). Always go through `conversations.ts` helpers; `ensureConversationsDir()` is called
  automatically by save/list operations. Every successful write updates the body and the sidecar
  atomically (temp file + rename); `deleteConversation` removes both inside the per-id write chain,
  so an autosave queued before the delete cannot recreate the record. `listConversations`,
  `searchConversations` and `listUnfedConversations` read sidecars and **backfill** a missing or
  corrupt sidecar from the body inside the write chain. Ids are validated against
  `SAFE_CONVERSATION_ID` before touching the filesystem.
  Writes for one id are serialized by a per-id chain; use `saveConversation` for whole-record
  writes and `mutateConversation(id, mutate)` for read-modify-write (KB-fed marking/reset). A
  mutation runs inside the same chain, so it cannot overwrite a newer autosave with the body it
  read first; returning `false` from the mutator cancels the write.
  `searchConversations` scans every type by title and flattened turn, expansion and canvas note content, ranking title
  matches first and returning a ±80-char excerpt around the newest matching turn (limit 100).
- **Hotkey registry** is in `config.ts:registerHotkey`. It auto-routes through the XDG
  portal on Wayland. `save-settings` calls it with `handleHotkeyPressed` before persisting —
  keep that callback wiring intact. Startup registration is wrapped too: if the stored hotkey
  throws, `index.ts` logs, retries `DEFAULT_HOTKEY`, and still opens the window.
- **`path` vs `path/posix`**: `config.ts` and `index.ts` use `path`,
  `lookup/capture.ts` and `lookup/window.ts` use `path/posix`. The tesseract cache path
  uses `path/posix` deliberately — match the existing import in the file you're editing.
- **`@renderer` path alias** is defined in `electron.vite.config.ts` as
  `src/renderer/src` and available for renderer imports, though current code uses
  relative paths to `shared/` instead.
- **Chat is the linear canvas and Canvas the free one (T100); plain chat and look-up are off by
  default.** The names in the interface are not the names in the code: the desktop's Chat tab, where
  the app opens, is a canvas record on the linear board (`CanvasView`), its Canvas tab one on the free
  board (`FreeCanvasView`, `layout.board: 'free'`), and the older message list (`source: 'chat'`,
  `Conversation.tsx`, "the chat view" or "chat window" in this file) is Plain chat, view
  `plain-chat`. `conversationLabel` names a conversation, from `ConversationMeta.board`; the extension
  keeps `CONVERSATION_SOURCE_LABELS`, having only the linear board and calling it a canvas. `App` holds
  one `useCanvas` per board. `chatEnabled` and `lookupEnabled` (Settings → General → Other ways to ask,
  `FeatureToggles.tsx`) gate plain chat and look-up. Ctrl/Cmd+N starts another of what is open (a
  canvas on the canvas), and a chat from any other view; a saved plain chat or look-up opened from a
  history still shows in its view while switched off. While look-up is off
  no hotkey is bound (`releaseHotkey` in `config.ts`; startup skips `registerHotkey`), the tray has
  no New Look-up (`buildTrayMenu`, rebuilt on every config change), and the Look-Up Guide, the
  hotkey field and the context source are hidden. The renderer reads both through `useFeatures`
  (`hooks/useFeatures.ts`), which the toggles update live with `announceFeatures`.
- **A settings save is merged over what is stored when it is written** (`saveSettingsPatch` in
  `config.ts`): the desktop can take seconds to bind a key, and a setting changed meanwhile must not be
  undone by the older save. Patches naming `hotkey` or `lookupEnabled` wait for each other, all others
  are saved at once, and the desktop is asked only when the key or its switch really changes. A refused
  key saves nothing and comes back as `keptHotkey`, which the field then shows.
- **Tray support**: `index.ts` creates a `Tray` with context menu (New Look-up while look-ups are on, Show Delta Explorer, Quit);
  `createTray()` is idempotent, so repeated `whenReady` paths cannot stack trays.
  `config.ts:currentCloseToTray` controls whether closing the main window hides to tray
  instead of quitting. The `close` handler in `createWindow` checks
  `currentCloseToTray && !isQuitting`, and `closed` clears the module ref via `clearMainWindow()`.
- **Shared streaming IPC (`chat-send`/`chat-expand`/`chat-cancel`)** responds via `safeSend`,
  which drops the message when the sender is destroyed. All responses are scoped to the sending
  webContents — safe for both windows to use the same channel family. `activeStreams` stores
  `{controller, senderId}` per `requestId`; a destroyed sender aborts its stream, and only the
  webContents that started a request may cancel it. Every stream answers through the one
  assistant role (`ASSISTANT_ROLE`, `'chat'`); the renderer's `role` payload field only shapes the
  system prompt there and main ignores it. Payloads are validated in `streaming.ts`. Chunks are batched deltas; the
  terminal message carries the full text. A cancelled send ends with
  `chat-response { text: partial, cancelled: true }`, a cancelled expand with
  `chat-expand-chunk { text: partial, done: true, cancelled: true }`. The renderer leaves a
  settled request out of its request book, so late chunks for it are no-ops.
- **The document base is the only personalization.** There is no learned prompt or keyword list:
  chat and lookup learn about the user solely through the memory instructions and tools. A model
  without tool support therefore gets no personalization, except in expand, which then gets the auto-loaded notes as text. Learning preferences live in the root
  `index-learning.md`, which the curator maintains. `migrateLegacyKbPrompt` moves an older
  install's `kb/prompt.txt` there once at startup and renames the old file `prompt.migrated.txt`.
- **A document base about the user lives in `{userData}/memories/`** (`~/.config/delta-explorer/memories/` on Linux). Its one purpose is to tailor answers so the user improves more effectively: both stages save and abstract what changes a future answer (knowledge level, gaps, goals, how they learn), not everything about the person. It is a nested tree of
  markdown files managed through the `memory_*` function tools (ls, cat, grep, write, edit, mkdir, mv,
  rm). These are not a real shell and must not become one: the model can receive untrusted screen
  text, so `memory/store.ts` implements each command in JS, confines every path to the root, refuses
  `..`, absolute paths and symlinks, and only touches `.md` files.
  - **The answer only reads; two stages write (T91: about two requests per answer).** Chat, canvas,
    look-up and expand answers get `memoryAgentFor('answer')`: `memory_ls`/`cat`/`grep` and the read
    rules, never a write tool, so the user never waits on a note and no note step resends the
    conversation. Stage one is a line in the reply of the pass after an answer (`generateGuidance`):
    `"note"`, what the user's own words showed about them, which `keepNote` adds to the inbox with
    the local date, at no request of its own (the first version only flagged the exchange, and in
    its first 75 passes never once did). `"remember": true`, only when the user asks to have
    something remembered, corrected or forgotten, starts the notes pass: `takeNotes` (`memory/notes.ts`)
    runs in the background, after the marks and title have gone to the window: the guidance request
    unchanged, its reply, then `buildNotesInstruction` with the memory rules (`MEMORY_NOTES_WRITE_RULES`)
    in that last user message, so the prefix stays cacheable, with the full tools (`memoryAgentFor('notes')`,
    6 steps). Notes are quick, dated lines in the file that covers the subject, or in the root
    `inbox.md` (`MEMORY_INBOX_FILE`), never reorganizing, and never part of the conversation. With
    guidance marks off the pass still runs for the title and the flag, unless the model holds no tools
    either; the look-up popup has no pass, so its conversations reach memory through the dream.
    Stage two is the dream (below): `runKbAnalysis` through the `kb-maintenance` role, whose
    `KB_MEMORY_SYSTEM_PROMPT` checks the notes against the conversations and empties the inbox,
    captures what they missed (deliberately aggressive), writes abstractions at a higher level of
    detail, and links related notes both ways. `withAutoLoadedMemories` gives an expansion the
    auto-loaded files as text only when the model has no tools. The curator also learns from
    expansions, via the selected passage and typed question in `buildConversationMaterial`.
  - **Inferences, as the global memory makes them.** The curator infers from what recurs across the
    whole base (dated occurrences with a count; one case stays an observation) and keeps the dated
    originals under their inference in a `## Log`, marked superseded rather than deleted. Learning
    preferences are the exception: low stakes and easy to correct, so one remark is enough for a bold,
    broad rule in `index-learning.md` ("inferred (bold)"), rewritten when contradicted. What the user
    knows still needs evidence.
  - **Diagram recipes.** Asked to remember how a kind of diagram is drawn, the notes pass saves the
    block the user accepted in `diagrams/<kind>.md` (`DIAGRAM_RECIPES_DIR`; _Visual Card and
    Symbolization_: "save the way of coding a custom type of diagrams into a skill file"). An answer
    reads the one for the kind it is about to draw, and the dream never rewords a block. Nothing is
    saved unasked: "Most users do not need one".
  - **The user's hand outranks the dream.** A save or delete on the Memory page is kept in
    `kb/corrections.json` (`recordCorrection`: the lines taken out and written) and given to the next
    dream's first pass ahead of the conversations; the curator brings the other files into line,
    logs a changed preference as the user's own correction and never infers the old one back. A pass
    that succeeds clears what it was given. What the user asked to have forgotten is never recorded
    again. Deleting a conversation also drops its notes' replies and its reviewed keys
    (`forgetConversation`).
  - **`index-learning.md` is written for whoever answers next**: whole sentences that say what to do
    and when, under 250 words, never lists of traits or subjects.
  - **Auto-loading.** A file directly in the root whose name starts with `index` is injected into
    every memory prompt (8k chars per file, 16k total), and so are the notes waiting in `inbox.md`
    (`waitingNotes`, 3k chars, the newest), so one card's note reaches the next before the dream
    files it. No other file ever is, including a nested
    `index.md`: the rest of the tree is listed by path and read on demand. The prompts state this rule
    to the agent (`AUTO_LOADED_MEMORY_PREFIX`), and still recommend subdirectory indexes and collection files.
  - **Transport.** Tools and instructions reach `callProviderStream` as one `AgentTools` value on the
    same OpenAI-compatible route for every provider, so they are not provider tools. The loop stops
    at `maxSteps` (answer 10, notes 6, curator 25), and the last step must answer in text. A model the catalog marks
    as tool-less gets no tools; for an unknown model, a 400/404/422 before any output retries once
    without tools or their instructions. The notes pass and the curator set `toolsRequired` instead:
    either case fails the pass (a curator failure surfaces in `kb-status`), so a conversation is never
    marked fed with nothing written.
  - **The user can read and correct it.** The Knowledge view's `MemoryBrowser` lists every file
    (`memoryFiles`, marking the auto-loaded ones "always read"), renders the open one and can edit or
    delete it. `memory/handlers.ts` goes through the same store functions as the tools, so a renderer
    payload meets the same path rules, and a write or delete broadcasts `memory-updated`. The browser
    follows that event; an open editor keeps its text and warns when the file changed under it. A file
    over the per-file limit reads cut, so it cannot be edited there (Open folder instead).
  - **A review says what it changed.** The curator's one-line reply per pass is kept, titled with its conversations:
    `KbRunResult.changes` → `kb/state.json` `lastChanges` (`normalizeKbChanges`: one line each, cut, at
    most `KB_CHANGES_LIMIT`) → `KbMaintenanceStatus.lastChanges`, shown under the status bar. A pass
    that learned nothing keeps the previous list.
  - **Indicator.** A successful mutation broadcasts `memory-updated` to every window, and
    `MemoryIndicator` shows a transient pill. It is not on a turn because curator writes happen with
    no reply on screen.
- **The assistant can read files and folders dropped on a conversation, read-only (T73, T77).**
  There is no app-wide materials folder and no Settings entry: what the user drags onto a canvas
  or the chat box belongs to that canvas or chat, is stored on its record as `materials`
  (`MaterialRef[]`: `{ id, name, kind, text? }`, `@delta/core/materials`; a look-up never has any) and
  is shown as chips, "Reading: ch3.pdf ×" (`MaterialChips`), in the canvas's bottom bar and above
  the chat box. × takes one off; a new canvas or chat starts with none.
  - **Drops.** `useMaterialsDrop` (`@delta/ui/lib/materials-drop`) takes a drag that carries
    files, several at once, and calls the optional `UiHost.dropMaterials` per file; the extension
    has none, so files do nothing there. Pictures are not materials: the chat box and both boards
    attach them to the question being written (Image attachments, below). The preload's `dropMaterials(file)` takes the path from the dropped `File` with
    `webUtils.getPathForFile`, never from a string the page passes (a made-up `File` has no path and
    is refused). Main's `materials-drop` grants it an id (`materials/grants.ts`, kept in
    `{userData}/config/materials.json`, the same id when the same path is dropped again) and returns
    only `{ id, name, kind }`, never a path.
  - **A short plain text file is copied, not read** (T147; the user, 2026-12-22: "single plain text files
    can be copies too so models won't read it each time. it's mostly folders and pdfs that models may
    need to read each time"). `copyableText` (`materials/store.ts`: UTF-8 text up to
    `MAX_COPIED_CHARS`, 24,000) returns its text with the grant, the record keeps it as
    `MaterialRef.text`, and `withCopiedFiles` puts it after the system prompt of every request of that
    conversation, pinned: about a token per four characters each time, cached by the provider, in
    place of a tool call and a second model step. Copies hold 48,000 characters together
    (`MAX_COPIED_TOTAL_CHARS`); a file past that, and any folder, PDF or longer file, stays a link that
    `materialIds` names. Dropping the file again replaces the copy.
  - **Reading starts by itself** (#146: fewer operations). A drop on the canvas puts a card centred
    at the drop point asking `dropQuestion` ("What is in ch3.pdf?"); a drop on an empty, idle chat
    box sends that question. A drop beside a typed draft or images only adds the chips, on both
    boards too; beside a blank composer on the free board its card keeps clear of the composer.
  - **Requests name ids, never paths.** `StreamRequest.materials` carries the asking conversation's
    ids (canvas sends and expansions, chat sends and expansions); main resolves them through the
    grants and ignores unknown ones, so a renderer payload cannot aim the tools anywhere the user
    did not drop. `resolveMaterialsRoot` turns them into a `MaterialsRoot`: one top-level entry per
    item (a second `notes` becomes `notes (2)`), a dropped file visible even with a hidden name,
    nothing beside the items readable. `withMaterials(agent, imageSupport, ids)` (chat, canvas and
    expand; never the curator or a look-up) adds the `materials_*` tools to the memory agent,
    appends `buildMaterialsPrompt` with the items' top two levels, and raises `maxSteps` to 16.
    They travel as the same `AgentTools`, so every provider gets them, Claude Code over the same
    MCP server. A model without tools gets no materials.
  - **Shell-like, not a shell.** `materials_ls`, `_find` (name glob), `_cat` (`start_line`/`line_count`),
    `_wc`, `_grep` and `_view` are each implemented in JS, like the memory tools and for the same reason:
    the model reads untrusted screen and file text, so there is no command execution and no write tool.
    `materials/store.ts` confines paths with `confinePath`, hides dotfiles and `node_modules`, never
    follows a symlink, tells text from binary by content, pages long files by line and gives grep a file
    and byte budget, reading between awaits so a large folder cannot stall the main process. Tool
    inputs are all required: optional fields break strict OpenAI-compatible tool schemas.
  - **PDFs and images are looked at, as pictures.** `materials_view` sends the file's bytes to a hidden,
    sandboxed `BrowserWindow` (`materials/render.ts`, the app bundle with `?role=render`; `main.tsx`
    then runs `materials-render.ts` instead of React). It draws PDF pages with `pdfjs-dist` (at most 4
    per call, long edge 1568px, JPEG) and returns each page's text layer too; images go through
    `fileToImageAttachment`. So PDF parsing stays out of the main process and no native canvas addon
    is needed. Import pdfjs's **legacy** build: the default one needs JavaScript newer than Electron
    39's Chromium and fails to draw. The window opens on demand, closes after 30s idle or with the
    last user window (`closeRenderWindow`), answers only its own `webContents`, and is never one of
    the user's windows (`isRenderWindow`, used by `activate`).
  - **Pictures follow the tool result as a user message.** A tool result is text on the
    OpenAI-compatible route, so the tool puts its pictures in `AgentTools.toolImages` by tool call id
    and `withToolImages` (`provider.ts`, from `prepareStep`) inserts a user message (`TOOL_IMAGES_NOTE`
    - `file` parts) after that tool message on every step, identically, so the prefix stays cacheable.
      They live only in the request: nothing is stored on a turn. At most 12 pictures per request. A
      model the catalog says reads no images, and Claude Code, get the text layer only
      (`modelImageSupport`); an unknown model is sent pictures, as with attachments. `materials_grep`
      does not search PDFs.
  - **The model can look at its own visual (#117 step 6).** `canvas_preview_visual` (canvas
    answers, only for a model that may read images: `CanvasToolOptions.preview`) sends the markdown
    to the same render window as a `visual` job; `visual-render.tsx` loads the app's CSS and
    `Markdown` on demand, draws it at a canvas card's width with motion off, presses Next `stage`
    times, and reports its box plus what drew (a block that fell back to its text, panels or
    elements that did not draw, the stage shown). Main makes the window 640×2000 and takes the box
    with `capturePage` (a never-shown window captures fine; the box is pinned to the top-left,
    since `#root` fills the viewport), and the PNG goes to the model through `toolImages`, which
    `withCanvasTools` and `withMaterials` share. `renderVisual` draws and captures one visual at a
    time (the window holds one drawing, captured after its job answers), so parallel calls queue.
    At most `CANVAS_PREVIEW_LIMIT` looks per answer;
    the user never sees them. Checked headless (xvfb, mock model calling the tool).
- **The assistant can read web pages by their address (`web_fetch`).** `withWeb` adds the tool to
  every assistant request that holds tools (chat, canvas, look-up, expansions; never the curator),
  with `WEB_PROMPT`. HTTP routes cannot search: the model reads a link the user gave or a page links to.
  Through Claude Code it may also search with the CLI's WebSearch (T130); the provider swaps
  `WEB_NO_SEARCH` for `WEB_SEARCH` in the prompt, shows "Searching the web for …" as activity, and the
  addresses in a search's results may then be opened (only a WebSearch call's results, by its id).
  The _Web search_ setting (Settings → Models, `ModelConfig.webSearch`, #186) picks where searches
  come from: `model` (default; the above), `exa` (every model gets `web_search`, at most 4 per
  answer, and Claude Code's own WebSearch is left off so there is one way to search; no key = no
  search) or `off`. The Exa key is sealed like a connection's and reaches the renderer as `hasApiKey`.
  - **Which addresses.** Only ones written in the request's messages (user turns, screen or page
    context, earlier answers) or in a page read during the same answer (`AllowedWebUrls`); a model
    that read hostile text must not be able to compose an address that carries the user's notes out
    in its query. Matching ignores scheme, fragment and a trailing slash, so `example.com/x` typed by
    the user may be fetched as https. A refused address tells the model to ask for the link.
  - **Fetching** (`web/fetch.ts`) runs in main with Node's fetch and a generic browser user agent:
    http(s) only, no credentials in the address, redirects followed by hand (at most 5), and each hop
    refused when its host is `localhost`/`.local` or resolves to a loopback, private, link-local or
    multicast address (the memory MCP server listens on loopback). 20s, 5 MB of HTML, 30 MB otherwise.
  - **Reading.** HTML goes to the render window as an `html` job; `web-markdown.ts` parses it with
    DOMParser, so nothing runs or loads, and keeps the main content (one `article`, else `main`, else
    the body; nav, footers, cookie banners, dropdowns and hidden markup left out), links resolved
    against the page, tables, code, and formulas as TeX (KaTeX, MathML annotations, Wikipedia's
    `data-mw`, MathJax 2), then the page's other links (no language switchers). A page is read in parts
    of ~12k characters, cached for the answer, at most 8 fetches an answer. A page with almost no text
    (built by JavaScript) is reported as unreadable rather than loaded in a browser window. PDFs are
    shown 4 pages a part, as pictures plus text, and images as they are, through `renderMaterial` and
    `toolImages` exactly as materials are. Text types are read as they are; anything else is refused.
- **Every conversation is one entity with type-specific properties.** A `ConversationRecord` has shared
  fields and `state.turns`, and `source` picks its type: a chat has nothing extra, a look-up holds
  `lookup.context`, a canvas holds `canvas`. Only the owning type may hold a property:
  `isConversationRecord` refuses a foreign one on save and `migrateConversationRecord`, run on every read,
  moves older `state.context`/`state.canvas` into place, so old files are rewritten on their next save.
  The chat hook's `ConversationState` is not a record; `linearStateOf`/`linearRecordOf` convert at the boundary.
- **Every history lists every type, and a type opens in its own view.** The Ctrl/Cmd+K list, Home's
  recents, the sidebar's Recent list (`SidebarRecents`, the newest 30 under the tabs, Chat the last tab), the canvas history menu and the popup's history button all show all three. A selection goes
  through `conversation-open`, where main adds a canvas's `board` from its record: `App` shows a canvas
  on its own board and a chat or look-up in the plain chat view. A look-up opened there keeps `source: 'lookup'` (`ConversationMeta.source` in the hook), its
  context still reaches the model and shows under "Screen context". A popup that saved a record holds
  it (`LookupSession.conversationId`): opening that record raises the popup instead, and deleting it
  closes the popup, since two writers would overwrite each other. Search also refuses to delete the
  chat or canvas open in the main window, and the popup's list cannot delete.
- **A canvas is a conversation record with a layout.** `source: 'canvas'` plus `canvas`
  (`CanvasLayout`: cards and viewport), so storage, atomic writes and the curator need nothing new.
  `state.turns` is a pool rather than a line: a card's history
  is `turnsThroughCard`, following `parentId`, so branches do not see each other. `normalizeCanvasLayout`
  distrusts the stored layout at load. An emptied canvas is deleted from disk.
- **The canvas has its own guide**, and the free board another (`packages/ui/src/canvas/free/AGENTS.md`). Its conventions (gestures, sessions, sizing, undo, links,
  stacking, keys, expansions as cards, the plane outside React) live in `packages/ui/AGENTS.md`.
  Read it before changing anything under `ui/canvas/` or the `shared/canvas*.ts` modules.
- **Visuals are fenced blocks the renderer draws.** A block whose language is a `VisualBlockKind`
  (`graph`, `chart`, `trace`, `network`, `mermaid`, `flow`, `cycle`, `timeline`, `tree`, `venn`, `matrix`, `scene`, `layout`) goes to `VisualBlock`
  instead of the code block, in every view. `graph` plots functions of x through
  `ui/lib/math-expression.ts`, a recursive-descent parser over a fixed grammar (never `eval`, which
  also keeps model text from running as code); y fits the curves between their 2nd and 98th
  percentiles, and the pen lifts at asymptotes. The syntax the model is taught (`VISUAL_BLOCK_SYNTAX`)
  and the parser must agree; a test parses every taught example. Lines that do not read are skipped,
  so a block still streaming draws what has arrived. A visual is all spans (an expansion frame's host
  is one), falls back to a column on narrow cards with container queries, takes its colours from
  tokens (graph series use the `--code-*` ones), and is one selection atom, like a code block.
- **A network is laid out for the model, never by it.** A `network` block only lists links
  (`A -> B: label`, `<->`, `--`, chains; at most 14 nodes and 24 links). `layoutNetwork`
  (`ui/lib/network-layout.ts`) places the nodes: a force layout run a fixed number of rounds from a
  ring, so it is deterministic, stretched to the box, then `separate` moves apart nodes whose boxes
  would cover each other. Links are curves between node centres under the node boxes, so an arrowhead
  sits along the line (a box of unknown size would hide one at the end); a pair of nodes joined twice
  bows its links apart, and a link to itself is a ring on the node's outer side. A step is one link,
  and a node appears with the first link that names it. `useLinkLabels` measures the boxes as drawn
  and slides each link's words along their own line to where they are clear; nodes are drawn over the
  words. When a node would still hide a good part of them (`is-crowded`), and on any narrow card, the
  links are shown as a list instead; a few short names (`is-small`) stay drawn at any width.
- **Concept maps are mermaid flowcharts (#116).** Models know mermaid, so a ```mermaid block whose
  first line is `flowchart`/`graph` is read by `parseMermaid` (ids, bracketed labels of every
  node shape, `-->`, `---`, `-.->`, `==>`, `<-->`, `|words|` and `-- words -->`, chains, `&`)
  into a `network` and drawn by the network view and theme; direction words are ignored (the
  network lays itself out). Any other mermaid diagram draws nothing, so its text shows.
- **Layouts and scenes are the open-ended visuals (review #90).** A `layout` arranges up to 6 other
  diagrams in `row` / `column` / `grid N` lines nested by indentation (3 deep), each diagram a line
  naming its kind with its own lines indented below. A `scene` (`ui/lib/scene.ts`) draws on its own
  plane, y up, square units: `point`, `line`, `arrow`, `polygon`, `circle`, `rect`, `text`, `plot`,
  with style words and `: label`; `group (dx, dy, deg)` and `repeat k (from, to)` hold what is
  indented under them; sliders (`ui/lib/sliders.ts`, shared with `graph`) and `let k = expr` give the
  numbers, every one a `math-expression.ts` expression; `[Heading]` lines make steps. `parseScene`
  keeps the tree of expressions, `drawScene` works it out at given slider values into plain shapes
  (groups as one affine matrix, repeats unrolled, at most 160 shapes), and `sceneView` fits the view
  over every slider's ends, as a graph does. A scene whose top level arranges (`row`, a kind's name)
  is parsed as a layout, so every layout is a scene, and a layout may hold `scene:` panels (a scene
  that arranges is refused there, so layouts never nest). Labels sit outside the plane's clip, and
  `--scene-k` (units per screen pixel, from a `ResizeObserver`) keeps labels, dots and arrowheads one
  size on screen in a narrow panel.
- **A scene's words are placed so they read as whose they are.** `placeSceneLabels` (`VisualBlock.tsx`)
  offers each label spots around its shape (either side of each segment, past a line's ends, eight
  sides of a point; `text` words nudged near where they were set) and `placeLabels`
  (`ui/lib/scene-labels.ts`, pure) picks, label by label, the spot whose box crosses the least
  drawing and other labels, and stays nearer its own shape than any other (`text` words are held to
  the shape `inferOwner` says they name: near, and centred on them). Where no spot beside the shape
  is clear, a spot in the padding above or below the plane with a dotted leader to it may win, and
  the viewBox grows to show it (`labelsExtent`). A flat scene of only open lines, dots and words may
  be drawn up to 3× taller than square (`sceneStretch`, the stretch whose labels sit best, each step
  costing a little), so words crowded between close rows fit; anything with a circle, closed figure,
  node, box or edge keeps square units. Free `text` is drawn with the labels, over the plane, with
  the same halo.
- **The scene is the root frame (#114, #115: the name stays `scene`).** Following the essay
  "Visual Card and Symbolization", a scene holds named elements (`A = …` before any shape),
  `node` (a small circle drawn at a fixed screen size, a graph's vertex), `box` (words in a
  box) and `array` (cells a unit high that meet as a trace's do), and edges between any two named elements (`A -> B: label`, `--`, `<->`, chains). A name
  only an edge mentions becomes a node. Nodes and boxes without coordinates are placed by
  `drawScene`: in layers (longest path, each node under the mean of its parents) when every edge
  among them points one way, else `layoutNetwork`'s force layout; `right of A` / `left of` /
  `above` / `below` `[by d]` place one beside another. Any diagram but a scene or layout can be
  an element (`T = trace (x, y, w, h)` + its lines indented), drawn by its own view in a
  `foreignObject`. Stages: `[Heading] 2s from <stage>`; lines in a stage change what is there
  (`A, B: filled blue`, `plain`, `hide`, `show`, `move A (x, y)`, `label A: …`). `drawScene(…,
stage)` applies the changes of the stage and the stages it carries on from (`stageChain`),
  marks later shapes `ahead` and leaves out shapes of stages it does not carry on from; without a
  stage it draws the lines as written. The stage's heading narrates under the plane. Edges are
  trimmed to their ends' outlines in pixel space (`edgeGeometry`), since nodes and boxes keep their
  screen size. `$…$` in a label is set by KaTeX in a `foreignObject` (`SceneLabel`). `wrapBoxes`
  breaks the words of boxes that would lie over each other, and an element at the plane's edge is
  drawn whole, outside the clip, the viewBox growing for it.
- **An array's cells are elements of their own.** `A = array indexed: 5 2 8 1` (rows apart by `/` or on
  indented lines) stands with its first cell's centre at its point. A `SceneRef` names cells wherever a
  name may stand: `A[2]`, `M[1,2]`, `A[1..3]`, `M[1,*]`, also `[1][2]`, `[:,1]` and Python's `[1:3]`, with
  expressions inside a `repeat`. Inside, every cell is a drawn shape named `A[row,column]`. `swap A[0],
A[3]` exchanges the two shapes and their names, so an index always names what stands there now, and
  pointers and edges stay with the place. An edge between two cells of a row or column bows over the
  cells between them. Every drawn shape has an `id` that outlives stages and moves.
- **An edge is one edge through the stages.** In a change it is meant by its name or by its ends
  (`hide A -> B`, the direction as written before the other one, never an edge of a later stage). The
  same pair written again in a later stage is not a second edge but the first with its new style or
  label (`A -> B red`, `A -> B: 4/9`), back if it was hidden; two in one stage are two edges.
- **What moves is seen moving.** `SceneStage` draws a change of stage by gliding each shape from its
  place in the last stage to the new one (`useGlide`, `shapeBetween` matched by `id`, `GLIDE_MS`, less
  when the stage is shorter), its label carried along rather than placed again on the way. A slider
  does not glide. `prefers-reduced-motion` and `data-still` on the root (the page that captures
  visuals) put everything in place at once.
- **Animated visuals are declarative scenes the reader paces.** The block says what the states are and
  the renderer moves between them; nothing plays on its own. `Stepped` (`VisualBlock.tsx`) holds the
  step and the controls (back, play, forward; play stops at the last state). A flow, cycle, timeline,
  tree or network rests showing everything, as before, and steps in the order its lines were written
  (`is-current`, `is-ahead`). A `chart` or `trace` with `[Heading]` frames always stands on one frame:
  each frame is the whole state, so a block still streaming draws the frames that have arrived, bars
  share one scale across frames, and a trace cell is keyed by its text so a changed value flashes. A
  `graph` line `a: min | max | start` declares a parameter (`isParameterName`: one letter, never x, y
  or e; at most 3), read before the curves so it may be declared after its use. Curves, vertical lines
  and point coordinates are `Fn(x, vars)`, a slider sets the value (or the reader types it into the value field, T70) and its play button sweeps it by
  `requestAnimationFrame`, and the view is fitted once to every parameter's ends and start
  (`parameterCorners`) so the axes stand still while the curve moves. For the same reason a point's
  label keeps one side for the whole motion (`settleLabels`). `button t: words` is a parameter from
  0 to 1 shown as a button, which plays it to its other end at each press. Motion between states is CSS
  transitions, switched off under `prefers-reduced-motion`. Give a new kind of motion a declarative
  form like these rather than model-written code.
- **Text fields get the native edit menu.** `installEditMenu` (every window, next to
  `guardWindowNavigation`) answers Electron's `context-menu` for editable targets with Cut/Copy/Paste,
  Select All and spelling suggestions. It only fires when the renderer did not cancel the event, so
  every renderer menu handler returns early on `isEditableTarget(e.target)` (`ui/lib/editable.ts`).
- **A popup arrives; it never just appears.** Menus, dropdowns, the expand field and the find
  bar ease in with `menuIn` (`ui/styles/expand.css`, `--dur-1`); dialogs over the window (Ctrl/Cmd+K,
  the shortcut list) fade their backdrop and ease the panel in over `--dur-2`, like the canvas's
  `ConfirmDialog`. A new popup does the same. `prefers-reduced-motion` cuts all of it (the desktop's
  `base.css`, and the extension's `src/ui/base.css` for its pages).
- **The curator sees the conversation's shape, not its storage order.** `buildSingleMaterial` asks
  `conversationExchanges` for question/answer pairs with a `parentId` (a chat is one line, a canvas
  follows its cards), then `splitIntoThreads` cuts them at forks, so shared history appears once and
  each branch says which thread it continues. A single line has no thread labels. Anything that gains
  branches, such as a future branching chat, only needs to report its exchanges there.
- **Chat and lookup are one assistant, with one model.** Model config v4 merged the chat and lookup
  roles: `RoleId` is `'chat'` (labelled Assistant: chat, look-ups, the canvas, expansions) and
  `'kb-maintenance'`. Only the window differs: same memory tools, curation and
  context budget, one `DELTA_SYSTEM_PROMPT` (it leaves depth and length to the learning preferences; `LOOKUP_WINDOW_NOTE` adds the only hard length limit), plus a
  one-way transfer, which turns the look-up into a chat with its context folded into a turn. The curator gets a lookup's turns and expansions but not its raw `state.context`.
- **A conversation names itself.** The first send keeps the title cut from the message
  (`buildConversationTitle`) and asks `conversation-generate-title` in parallel (`CONVERSATION_TITLE_SYSTEM_PROMPT`,
  cleaned by `cleanGeneratedTitle`). The answer replaces the title only if it is still the cut one, so a
  rename wins; it saves with `touchContent: false`. The canvas does the same through the optional
  `UiHost.generateTitle` (the extension leaves it out).
- **The user may choose an answer's length; by default the model does** (T86, _Convenient Interaction
  of Canvas_: "three prompt presets (other than the default empty one) … in number of sentences plus
  some adjective"; _Word Limit and Model Response_ still holds for none). Alt+1, Alt+2 and Alt+3 in the
  chat composer, the canvas draft and the expand field choose brief (2–3 sentences, concise),
  standard (5–8) or detailed (12–20); Alt+0 or a click on the chip (`AnswerLengthChip`) goes back to
  none. The choice is kept as `answerLength` on the user turn or the `ExpansionNode` that asked
  (`insertExpansionInTurns` takes it), and `withAnswerLength` adds `buildAnswerLengthInstruction` to
  the message being answered only, at every place a request is built: chat sends, resends and
  expansions (`useChatStreaming`), `messageCardRequest`, `expansionCardRequest`, and the guidance
  requests that repeat them, so a cached prefix stays identical. Edit and resend keep it; the chat's
  chip clears after each send. Not offered: the look-up popup, the extension's own chat and page
  expansions (its canvas has it, being the shared one).
- **Guidance marks point at what to explore, inside the text.** The essay "Guided Learning and
  Exploration" (vault) asks for guidance that comes out of the answer rather than "next steps" after
  it. After a chat answer, an expansion answer or a canvas card's answer finishes whole (not in the
  look-up popup, not in the extension, whose host has no `guidance`), the renderer sends
  `chat-guidance` with the request as a follow-up would send it, ending with the answer (the same
  pass decides whether notes are taken, T91; see the document base below).
  `generateGuidance` asks the assistant's model, without tools, with `buildGuidanceInstruction` and
  the auto-loaded notes (so it leaves out what the user knows; the newest marks they expanded and silenced in that
  conversation are named too, `withGuidanceHistory`, so a Silence counts for the next answer and not only after the dream).
  What is known about the user filters by leaving out, never by picking favourites (the essay: "blacklist instead of
  whitelisting"): what they explored is no limit on what may be marked. The pass holds no tools, so what the answer read
  (`web_fetch`, `materials_cat`, `materials_view`; `main/answer-reading.ts`, in memory, for the newest answers, found by the
  answer's text) goes along as an excerpt of at most `GUIDANCE_READING_CHARS` (`readingExcerpt`: a long text gives passages
  from all along it), and is left out when a small context window would drop the conversation for it. It asks for at most
  `guidanceMarkLimit(answer)` passages (one per `GUIDANCE_WORDS_PER_MARK` = 75 words, at least one; T64), each a _gray area_ (more information on the topic: from the original
  text, or the detail the answer did not cover) or a _conflict_ (information that strays from the
  topic, to encourage free exploration; T88, _Convenient Interaction of Canvas_: "We want more
  information"; a conflict that names a belief stays one, #168). The UI calls them "Explore" and
  "Delta" (review #88), while code, saved data and the model prompt keep the old names. Every mark's
  question asks for information, never one the reader could answer by thinking. Each is quoted (a short phrase: `GUIDANCE_QUOTE_WORDS`, longer replies dropped), with the question an
  expansion would ask. `placeGuidanceMarks` finds each quote and keeps it only on a range an expansion
  could take (`guidanceAnchor`: `anchoredRange`), clear of expansions and other marks, and only if the
  answer is still the same text; an answer is marked once (`marks` set, even empty, is never asked
  again). `GuidanceMark`s live on `Turn.marks` / `ExpansionNode.marks` like highlights (repaired by
  `soundTurnMarks`, dropped with a regenerated expansion's answer). `Markdown` draws open marks as
  `.md-guidance` only when given `onGuidance`, and not under an expansion on the same words: a dashed
  line (amber for a gray area, dark green for a conflict) over the mark's pieces, closed only at its
  first and last piece (`md-guidance-first` / `-last`, set by `prepareMarkdownTree`), so a mark across
  emphasis reads as one passage. `useGuidanceHover` lights every piece of the hovered mark and shows a
  bar in a portal with the mark's question, then Silence and Expand as equal choices (T66); Ctrl/Cmd + click on a
  mark silences it at once (and stops, so the canvas does not select the card). A mark's first piece
  is a Tab stop (`role="button"`, like a term): focus shows the same bar, Enter expands, Delete or
  Backspace silences (the key stops at the mark, and focus goes back to the card). React bubbles portal
  events through the answer and its card, so the answer ignores mouse movement outside its own text
  and the bar stops its presses and clicks.
  Expand opens an ordinary expansion with the mark's question and marks it `expanded`. On the canvas
  there is no drawing step: the guidance pass also names each mark's `side` (left, right, below) and
  `size` (small, medium, large), and `guidanceCardRect` (`shared/canvas-spawn.ts`) places the card
  there, clear of other cards (right and medium by default); the size is only where the card starts,
  as it grows to fit its answer. Silence marks it `silenced`; both
  save with `touchContent: true`, and `buildSingleMaterial` lists them under "Guidance marks the user
  answered" for the curator, each with the question it offered.
  **A question the model wrote is never the user's words**: one from a mark (`offeredByMark`) reaches the curator as
  "Offered by the assistant, and followed", one on a card the model added (`spawned`) as "Card the assistant added", and
  neither counts in `userTextsOf`. Before that, dreams quoted them as the user's; `kb/own-questions.ts` puts
  the conversations holding one back in the queue, once (`state.json → questionsSorted`), with only those questions unread. Settings → General → Guidance marks turns the marks off; the pass
  then asks only for the title and the notes flag.
  The same pass gives the answer a title of at most ten words (T83, _Convenient Interaction of
  Canvas_; `GUIDANCE_TITLE_WORDS`): the reply is `{"title", "marks"}` (`parseGuidanceReply` still
  reads a bare array of marks), and the title is kept as `Turn.title` / `ExpansionNode.title`
  (`setGuidanceInTurns`, once per answer, with or without marks; cleared with a regenerated
  expansion's answer; plain text through `soundTitle`). It replaced T80's 40–80-word `summary`,
  which the essay discards: a stored one is no longer read and drops on the next save (`withTitle`).
  A canvas card's title bar shows the title instead of the question, which opens the body
  (`.canvas-card-question`), and so does a card standing as a title beside the thread and a node of
  the tree view (see `packages/ui/AGENTS.md`). An answer the pass did not name gets a title on its own
  (`chat-answer-title` → `generateAnswerTitle`, only the answer and `buildTitleInstruction`, read by
  `parseTitleReply`): on the canvas when the pass brings none (marks switched off, #156, or a
  failed pass), and for cards answered before titles the first time they stand as titles or the tree
  view opens (#157, `titleCards`). Each answer is asked once a session; the chat asks
  for none (its pass still keeps a title, which no chat view shows).
- **Belief notes let a Delta mark push against what this user said (#129, an experiment).**
  `settings.json → beliefNotes` (default off, Settings → General → Belief notes) does three things,
  and off, none of them: the curator works a fifth step, Positions (`buildKbMemorySystemPrompt(true)`),
  writing what the user said they believe, and predictions they got wrong, as `## belief: <id>`
  sections in `beliefs/<subject>.md` (`BELIEF_NOTE_FORMAT`: inference on top, dated quotes with the
  conversation id below, which `buildSingleMaterial(record, { beliefs })` supplies); `generateGuidance`
  gives the model the beliefs whose `Bears on:` subjects appear in the question and answer
  (`beliefsForGuidance`: at most `BELIEF_EXCERPT_LIMIT`, `BELIEF_TOKEN_BUDGET` tokens), and a conflict
  may name one by id only; and Expand or Silence on such a mark appends a dated `Feedback:` line
  (`beliefFeedbackFor` → `belief-feedback` / `UiHost.beliefFeedback` → `recordBeliefFeedback`).
  A quote reaches a mark only if `quoteIsTheirs` finds it in a user message or typed expansion question
  of the conversation it cites, and the mark's `belief` (quote, date) is copied from the note by
  main, never written by the model; `useGuidanceHover` shows it under the question ("You said “…” on
  11-28"). The memory tools hide `beliefs/` from chat always and from the curator while off
  (`hideBeliefs`), so nothing else reads or tidies it; the Knowledge view still lists it.
- **Highlights mark what the user found important.** `Turn.highlights` and `ExpansionNode.highlights`
  are offset ranges into `content`/`answer`, like expansion anchors but decorations: they may cross
  blocks and expansions. `prepareMarkdownTree` cuts sourced text at their edges (each piece keeps its
  own `data-src`) and `Markdown` renders `.md-highlight`. The selection bar's Highlight toggles one
  (`toggleHighlightInTurns`), saves with `touchContent: true` so the curator sees it again, and
  regenerating an expansion drops its answer's highlights. `buildSingleMaterial` lists them under
  "Highlighted by the user", and `KB_MEMORY_SYSTEM_PROMPT` tells the curator to weigh them.
  `migrateConversationRecord` repairs stored ones (`soundTurnHighlights`).
- **A highlight can hold the user's own note (T122, #188 "beside the card").** `TextHighlight.note`
  (`setHighlightNoteInTurns`, kept when highlights merge or a Transform cuts them). On the Chat board
  Highlight (button or Ctrl/Cmd+H) opens the new highlight's note field at once (`highlightWithNote`
  in `CanvasView`, `HighlightNotes.tsx` in the card's right margin, context in `highlight-notes.ts`):
  Enter keeps it, Esc leaves a plain highlight; removing a highlight that holds a note asks first,
  as that is no undo step; folded, a note is a gold rule along its passage, with a
  dot while a reply is unread. Replies cost no call of their own (#188: "we won't have more than 2
  calls per cards"): the dream's material lists each new note with its `noteId`
  (`MaterialOptions.replies`, the dream only), and the curator answers it with `reply_to_note`
  (`main/kb/note-reply-tool.ts`). Replies live apart from the records, in `kb/note-replies.json`
  (`NoteReply`, `note-replies.ts`), because the dream writes while a conversation may be open and
  saving; an edited note has a new id and is read again. Explored lists them first, unread on top
  (`note-replies-list` / `-seen` IPC, `UiHost.noteReplies`).
- **Transform rewrites a passage of an answer in place (T90, _Convenient Interaction of Canvas_:
  "Transform will make edits on the original message, including deleting completely").** The
  selection bar's Transform and Ctrl/Cmd+T open the expand field in `mode: 'transform'` (no length
  chip, no images); a typed instruction says how, and Enter blank simplifies
  (`TRANSFORM_DEFAULT_INSTRUCTION`). Only answers, never the user's messages or a page card; the
  chat window and the canvas, not the look-up popup or the extension (its host has no
  `transform`). Any selection: `transformRange` keeps one inside a block as an expansion would
  take it and widens one across blocks to the whole blocks it touches (paragraphs, list items,
  table rows), so the new markdown never starts inside a marker, fence or emphasis. Expansions
  and marks overlapping the passage go with it (their cards too on the canvas), highlights are
  cut at its edges, and what follows shifts (`transformInTurns`); the hook asks first when an
  expansion or a highlight would go, never for marks alone (they are the model's, and no card
  hangs from one, T95). The request is `chat-transform`: the conversation as a follow-up would send it,
  ending with the answer, plus the passage, ~200 characters either side and the instruction
  (`buildTransformInstruction`, with the auto-loaded notes); the model replies with the new
  markdown only, or with `TRANSFORM_REMOVED` to delete it, when asked to or when nothing in it is
  worth keeping, or with `TRANSFORM_UNCHANGED` when it already is what was asked (T110). A removal takes what
  would be left around nothing (`removalRange`: a bullet, a heading's marks, a table row's line);
  an unchanged passage makes no undo step and no note, only a notice. The passage is tinted
  through the CSS Custom Highlight API (`::highlight(delta-transform)`), and the rewrite shows in its
  place as it is written (T98): main sends the whole text so far on `chat-transform-text`, and
  `previewTransforms` puts it in the turns a card or turn **shows**, never in the document, with the
  text `inert` meanwhile since its offsets are not the answer's; a fenced block still open is closed
  in it, or it would take in the text after the passage. A reply that is one fenced block keeps its
  fence unless it only wraps the reply (bare, or `markdown`), and gets lines of its own
  (`onOwnLines`). The finished reply goes in only where its passage still stands; on the boards
  another passage of the same answer may be rewritten meanwhile, and this one moves with the text
  (`targetAfter`). It is an undo step (the chat's history
  stack holds a `TransformRecord`; the canvas records a patch), and each answer keeps
  `transforms` (`TransformNote`: an excerpt and the instruction), which `buildSingleMaterial`
  lists for the curator as evidence of how the user likes things explained.
  **Transform keeps the answer's tools (T121, the user: "so I can actually just specifically ask
  it to take notes in transform").** `generateTransform` gives the model the notes pass's memory
  tools (`memoryAgentFor('notes')`, not required) and, asked from a board card (`request.canvas`),
  the canvas tools; their rules go in the last message (`buildTransformToolsNote`), so the request
  before it stays the answer's. It uses them only when the instruction asks, and an instruction
  that asks only for a note or a card is answered `TRANSFORM_UNCHANGED`. Text of a step that ended
  in tool calls is not the rewrite (`AgentTools.onStepEnd`). The reply's `done` ("took a note",
  "added 2 cards") becomes the notice (`transformUnchangedNotice`, `transformDoneNotice`); the
  cards come on `chat-transform-card` and the board places them beside the card that shows the
  passage (the expansion's own, for a passage of its answer) once the reply is in, whatever became
  of the passage.
- **Edit and resend never removes cards on the linear board (T131).** `handleEdit` in `CanvasView`
  answers a card again in place (`editCard`) only while nothing hangs from it; with cards after or
  beside it, or highlights (and their notes) in its answer, `branchCard` in `useCanvas` asks the question as a new card under the same parent
  (another expansion of the same passage for an expansion, a thread of its own for a first card).
  A card asked again takes its waiting size before any text comes (T132: a layout effect in
  `CanvasCardView` refits it). The free board still asks, then replaces.
- **Cards of the thread touch, and what stands beside it is moved by side or order only (T97).**
  `linearLayout` leaves no gap between successive cards; a corner at a join is square when the
  neighbour is at least as wide, and an expansion over its host stays rounded. A fork's other
  branches stand level with the title bar of the one switched on (`BRANCH_GAP`), tied to the join
  by `.canvas-fork`; expansions stand further out (`EXPANSION_GAP`) and make room for the branches,
  never the reverse. A model card's `relation` is written in its title bar, as no line joins the
  cards. Dragging a title (`useBesideDrag`) or Shift+←/→ stores `side` on an expansion or visual,
  or `order` on a fork's cards: never a position. `order` changes where branches stand, not which
  one a fork goes on with (the newest asked, `CanvasChildren.newest`).
- **A selection in an answer owns the arrow keys, and what is about it stays on it (T95).** With
  text selected, ←/→ move the selection's end (Ctrl: by a word) and Shift+↑/↓ move it by a line;
  `moveSelectionEnd` runs in the capture phase, before the canvas's ←/→, and never closes the
  selection or leaves its card. The selection bar and the Expand/Transform field follow their
  passage frame by frame, since the canvas moves its plane with a transform and sends no scroll
  event. A field takes the text's focus, so its passage is painted (`::highlight(delta-passage)`)
  until it closes. Three clicks end a range at the start of whatever comes next, so every
  selection is read through `textRange`.
- **Sends are context-budgeted.** `applyContextBudget(messages, role)` drops the oldest non-system messages until the estimate
  fits 85% of the model's context window minus its output reserve. It is fail-open: an unassigned
  role, unknown model, missing `contextWindow`, or any error returns the messages untouched.
  Quality of the current turn must never depend on catalog availability.
- **Expand data model is offset-anchored markdown, not DOM-first.** A turn is
  `{ content: markdown, expansions: ExpansionNode[] }`. Each node stores absolute
  `[start, end)` offsets into `content` (or into its parent's `answer` for nested frames),
  the `originalText` snapshot, the streamed markdown `answer`, `status`, `folded`, and
  `children`. Every mutation is a pure function in `shared/rich-text.ts`; `ExpansionFrame`
  re-renders from that data. There is exactly one copy of the text.
- **Transfer (lookup → chat) marshals the full `ConversationState`** via
  `lookup-transfer` IPC. The main process transforms screen context into a user turn
  via `buildScreenContextMessage`, then **persists before it closes anything**: a failed save is
  reported to the popup (`ai-error`) and the popup stays open so the chat is not lost. Only after
  a successful write does it close the popup and deliver
  `{state, conversationId, conversationTitle, conversationCreatedAt}`, either to the existing
  main window or to a freshly created one once its renderer finishes loading. The chat hook
  cancels every in-flight request, hydrates the payload into its `useState`, seeds its meta from
  `conversationCreatedAt` so later saves update the same record, and resets
  `expansionIdCounter` past the max imported id. No DOM serialization needed.
- **Conversation auto-save fires on response completion (including stopped/partial), error,
  expand done, fold, and unfold.** `hooks/chat/persistence.ts` turns the newest state into a
  record via `persistableTurns()` (blank assistant placeholders dropped) and skips conversations
  with no persistable turns. Saves are serialised per id in main, transient `loading` expansions
  are finalised into errors before writing, and the record carries `updatedAt` (last _content_
  change) — fold/dismiss/rename never bump content recency, so they cannot reorder recents.
  `createdAt` is set once on the first send. Renderer autosaves cannot set `kbFed` (main merges
  it from the existing file), but a newer `updatedAt` clears it, so turns and expansions added after
  a curator pass are curated too. `markConversationKbFed(id, curatedUpdatedAt)` refuses to mark a
  record that changed during the pass. A stop after output keeps the partial text and saves it; a stop
  before the first token saves only the user turn. Empty conversations are never saved. Error
  turns are persisted for Retry. A failed save resolves to `{ ok: false, error }` (never rejects): the
  chat shows it above the composer until the next successful save, and opening another
  conversation stays on the unsaved one when its pre-switch save fails.
- **Stop/retry/regenerate live in the chat window and the look-up popup**: while loading, the composer send button
  becomes a Stop button wired to `stop()` (Escape triggers it too, unless a menu, prompt, search
  or editor claims the key first), which cancels in-flight expands first and then the
  active send. An assistant turn with `error: true` renders Retry; `retry(turnId)` and
  `regenerate(turnId)` share `replaceAssistantTurn`, dropping that answer and everything after
  it, keeping the preceding user turn, and re-sending the serialized conversation. Regenerate is
  also offered on successful answers and confirms when later turns would be dropped.
  Editing a user message (`editMessage`) runs the same truncate-and-resend path
  (`truncateAndResend`): the edited turn and everything after it are replaced by the new text and
  a fresh answer; the UI confirms only when more than that one answer would be dropped.
  Up in an empty composer opens that editor on the newest user message (`lastUserTurnId`), through
  `Turn`'s `editRequest` key, so it is the same path as the Edit button. The look-up popup gives its
  turns the same Retry, Regenerate and Edit (same confirmations), shows a Stop button in its header
  while loading, and its Escape stops an answer before it clears the Ask field or closes the window.
  `serializeForChat` omits assistant turns that are `error: true` or have blank/whitespace
  content (in-flight/legacy placeholders), so neither error text nor empty placeholders are
  replayed to the model; error turns stay on disk so Retry survives a reload.
- **Tool calls show while the user waits.** `streamToSender` wraps the request's tools with
  `withToolActivity`, so every call (HTTP route and Claude Code's MCP route alike) sends `chat-activity`
  with a label from `toolActivityLabel`, after flushing buffered text so a later chunk always follows
  it. The label stands until text arrives, because the model's next step is what the user waits for.
  The UI keeps labels by request (`UiHost`'s optional `activity` listener; the chat hook's transport),
  records the turn or expansion each answers, and provides them as `ToolActivityContext`; the chat
  turn, expansion frame and canvas card show `ToolActivityLine` in place of their placeholder, or under
  the partial text. A dropped request's label is forgotten when the next request registers (chat) or
  the book syncs (canvas). The extension's host never reports activity.
  The notes pass after an answer reports too (T98): `chat-notes` carries its labels by the guidance
  request's id and always ends with `null`; the canvas shows them in the card's foot
  (`.canvas-card-noting`, room the body always keeps), from `ToolActivity.notes`, so nothing moves.
- **Auto-scroll is a pin, not a proximity check.** `ui/lib/stick-to-bottom.ts` follows new
  chunks only while the reader is at the bottom. Scrolling up unpins the view immediately, so
  streaming can never drag the reader back down; returning to the bottom, clicking Latest, or
  sending a message re-pins. The main chat and the lookup popup share the hook. Code that scrolls the view away
  from the bottom (the find bar) calls `release`, or a resize in that frame glues it back down.
- **Every navigation action drops its in-flight requests.** `stop`, `newChat`, `loadConversation`
  and conversation replacement cancel all pending ids, while `retry`/`regenerate` cancel only
  expands attached to the turns they drop. The request book (`hooks/chat/requests.ts`) is
  updated before `chatCancel`, so late chunks for a dropped id are no-ops rather than writes to
  a turn that no longer exists.
- **App-level chat chrome.** `App.tsx` owns the Ctrl/Cmd+N (new chat, switches to Chat),
  Ctrl/Cmd+K (search), Ctrl/Cmd+, (Settings), Ctrl/Cmd+/ (shortcut list) and Ctrl/Cmd+1 to 9 (the sidebar's
  entries from the top, `hooks/view-keys.ts`; a view that is switched off has no number) listeners, the `ConversationSearch`
  modal, the `ShortcutsDialog` (`components/KeyboardShortcuts.tsx`, whose `SHORTCUTS` the Look-Up Guide
  renders too, so add a key there once) and the composer draft, so they
  work from every view and the draft survives `Conversation` unmounting. A board keeps its half-written
  questions by itself, per conversation and in memory (`ui/lib/kept.ts`: Chat's composers through
  `useComposers`, the free board's through `useKeepComposer`, those of expansions standing on the board
  through `keepFor`), so neither another view nor another conversation loses one; Esc or sending it does. The keys that change the view take focus off the
  field first, as a click would, which is what saves a note. The window opens on the
  Chat tab with a new, empty chat on the linear board (`useCanvas(…, { startFresh: true })`), never the last one,
  and its question field closed until the user types or presses Enter. The Home view lists the
  five most recent conversations (`conversation-list`), with "See all conversations" under them
  opening the same Ctrl/Cmd+K list, which shows every conversation on an empty query. On startup, a config with no connection
  (`hasNoConnections` in `shared/models.ts`) opens Settings on the Models tab instead of Home, unless
  the user has already left Home. Connections come first there, and the first one added becomes the
  Assistant's (`handleAdd` in `ModelsTab.tsx`) on the model `startingModel` names, since the demo model stops
  answering then; Memory Maintenance stays unassigned until the user picks a model for it. Deleting the open conversation goes through
  its own toolbar (`deleteConversation` in the hook detaches the meta first so no autosave follows).
- **Find in conversation never touches the DOM.** Ctrl/Cmd+F opens `FindBar` in the chat view. It reads
  the text nodes under `.chat-scroll` (formulas and editors skipped), matches across node boundaries
  (`findTextMatches`), and paints `Range`s through `CSS.highlights` (`::highlight(delta-find)`), so
  React's nodes and the `data-src` offsets stay as they are and the input keeps the focus, which
  `webContents.findInPage` does not allow. Matches are read again as text streams in, but the view
  scrolls only when the query or the step changes. Escape is claimed by the bar, so it does not stop an answer.
  A Ctrl/Cmd+K result that matched a message opens its chat or look-up with the bar already on the
  query, at the newest match (the one the snippet quotes): `ConversationSearch` hands `onSelect` the
  query (`findQueryForResult`), `App` keeps it until main answers `conversation-open` for that id, and
  `Conversation` opens the bar once that conversation is the one loaded (`FindRequest`). No turn id
  crosses IPC. Title matches, canvases and the popup's list just open.
- **The main window opens where it was left.** `window-state.ts` saves size, position and the maximized
  flag to `config/window-state.json` (its own file, since a settings write announces a config change),
  debounced and once more on close. `fitWindowState` clamps the size to the displays present and drops
  a position that is off screen; a Wayland session reports no position, so only the size is kept there.
- **Rename is metadata-only.** `renameConversation(title)` trims to the title limit, updates the
  in-memory meta and saves with `touchContent: false`: the body's `title` changes but
  `updatedAt` does not, so the recents list keeps its order. Inline editing in
  `Conversation.tsx` commits on blur/Enter and cancels on Escape.
- **Export writes markdown through the main process.** `conversation-export` renders the record
  (expansions quoted one level deeper per reply, failed/blank assistant turns skipped) and writes
  it atomically to the path chosen in the system save dialog. The UI shows
  idle → `Exporting…` → `Saved` (2s) or an inline error; the `'Canceled.'` error is a no-op.
  Copy puts the same markdown on the clipboard through `conversation-copy` (main writes it, as the
  record is read from disk there).
- **KB maintenance is the dream, about once a day (T91), independent of sessions.** There is no
  per-conversation curator any more. `kb/maintenance.ts` looks at launch (after 60s) and every hour
  while the app is open: a dream is due `DREAM_INTERVAL_MS` (20h) after the last one finished
  (`kb/state.json` `lastDreamAt`; never dreamed means due now), and waits until no conversation was
  saved for `DREAM_QUIET_MS` (10 min), so it never runs mid-session (`nextDreamAt`). A config change
  looks again after 20s. A run reads every unfed conversation, newest first, but only what is new
  since the last dream: `buildConversationMaterial` keys each exchange, expanded term, highlight,
  answered mark and transform by content, `kb/reviewed.json` keeps the keys a dream read per
  conversation, and items read before are left out (a thread's earlier exchanges are counted). A
  conversation with nothing new is marked fed without a call. `packDreamBatches` puts several
  conversations in one curator pass (60k characters, 8 at most), at most `DREAM_MAX_PASSES` (6) a
  run; a longer queue continues after 45s, or once the user has left the conversations alone, and
  the dream is finished, `lastDreamAt` set, once nothing saved before it began is left
  (`leftOfDream`): what the user writes while it runs waits for the next one. Failures back off 2m → 30m as the same dream. `kbFed` and `markConversationKbFed` keep
  their meaning. All runs (manual or automatic) share one queue, so writes never interleave.
  Nothing runs without a `kb-maintenance` model, and `settings.json → kbAutoMaintain` (default true,
  Settings → General) stops it. Status is pushed as `kb-status` (`nextDreamAt` while conversations
  wait); the Knowledge view renders it. Manual Analyze runs the dream now; Re-analyze reads the last
  N whole and marks nothing.
- **Every model call is logged (T91).** `callProviderStream` takes a `RequestKind` (answer, expand,
  guidance, notes, title, conversation-title, transform, dream) and `logRequest` appends one line per
  step to `{userData}/logs/requests.jsonl` (rolled over at 2 MB to `requests.1.jsonl`) with the input,
  cached and output tokens: streams ask for usage (`includeUsage`, `stream_options`), and DeepSeek's
  `prompt_cache_hit_tokens` is read from the raw usage. Claude Code logs the request without tokens.
  The target is about two requests per answer (the answer, the pass after it) plus a few note steps.
- **Markdown is rendered, never flattened for display.** `Markdown.tsx` runs
  `remark-parse` + `remark-gfm` → `mdast-util-to-hast` → `hast-util-to-jsx-runtime`. Every
  mdast text node becomes `<span data-src={absoluteOffset}>text</span>`: that span _is_ the
  DOM↔source map. Two component maps: block mode (real `p`, `ul`, `ol`, `li`, `pre`,
  `table`, `blockquote`, `h1-3`) for turn content, and inline mode (only `span`/`code`/
  `strong`/`em`/`del`/`a`, with `md-p`/`md-list`/`md-li`/`md-pre`/… classes) inside an
  expansion frame, whose host is a `<span>`. `flattenMarkdown` remains only for titles and
  search.
- **Links open in the system browser.** `Anchor` renders `target="_blank"` and does not intercept
  the click: `setWindowOpenHandler` in `window-guards.ts` hands http(s) URLs to `shell.openExternal`.
  The renderer allowlist must match `isSafeExternalUrl`, so every other scheme (`mailto:` included)
  renders as plain text instead of a link that does nothing. The tooltip always shows the real URL,
  never a model-written title.
- **Fenced code is highlighted without touching offsets.** `highlightCode` only wraps text in
  `hljs-*` spans; the text is unchanged. Since T65 the text of a fenced block (not a diagram
  language, and only when its content is its verbatim source slice, so not indented in a list)
  is targetable: `withCodeText` gives the `code` node one text child, expansions and marks
  splice into it like a paragraph's, and `overlayCode` lays the sourced pieces (each a
  `data-src` span) and expansion elements over the highlighted tree. Part of one line is a
  `text` target; a range over several lines widens to the whole block (`atom`), as do saved
  whole-block expansions. Copy reads the code from the `pre`'s `data-code`, never the page text. Blocks over 20k chars stay plain because
  highlighting re-runs on every streamed chunk.
- **Math must never move an offset.** `parseMarkdown` is the single entry point. `\(…\)` and
  `\[…\]` are rewritten to `$$` in place (both delimiters are two characters, code is skipped);
  `\[` counts only on its own line, so an escaped citation like `\[1\]` stays text. Prose dollars
  ("$5 and $10", Pandoc's rule) are demoted back to merged text nodes. A formula has no `data-src`,
  so it cannot be an expansion target. `electron.vite.config.ts` never inlines fonts, because the CSP
  has no `data:` in `font-src`. KaTeX runs with `trust: false`; `MathFormula` is the only
  `dangerouslySetInnerHTML` in the renderer, so keep that option.
- **Theme is `nativeTheme.themeSource`, not renderer state.** `applyAppSettings` sets it and CSS
  follows `prefers-color-scheme`: only the tokens in `base.css` differ, every open window restyles
  live, a new one paints correctly from its first frame, and there is no theme IPC. Hardcoded colours
  in a surface stylesheet break this, so use a token.
- **Image attachments live inline on the user turn** (`Turn.attachments`, base64 in `{id}.json`, never
  in the sidecar). The chat composer, `ExpandPrompt`, both boards' composer (`CanvasDraft`) and a card's question
  editor take them by paste or drop (the first two by picker too; T147). On a board, a picture pasted or dropped anywhere goes to
  the question being written (composer, expansion or edited question), or opens a composer (`useDraftPictures`); it stays with the card's question for all that continues it,
  shows under the question (`CardPictures`), and one sent with no words asks `imagesQuestion`. And
  an expansion keeps its images on `ExpansionNode.attachments`; the lookup popup's paste still means OCR. The renderer re-encodes to a JPEG under 1568px, which also strips EXIF, and
  `ProviderMessage.images` carries them to `provider.ts`, where they become SDK `file` parts on the one
  OpenAI-compatible route. `chat-send` and `chat-expand` run `fitImagesToSupport`: on a model the catalog says is
  text-only, images in the message being sent are refused and earlier ones become `IMAGE_OMITTED_NOTE`,
  so a model switch cannot strand a chat. Unknown models are sent as-is and the provider decides. Each
  image counts as `IMAGE_TOKEN_ESTIMATE` in the context budget. KB analysis, search and
  titles use text only; export writes a `_[Image: name]_` line.
- **Selections are mapped by offset, never by string search.** `useExpansionContextMenu`
  resolves each Range endpoint to its nearest `[data-src]` leaf plus the character offset (or the
  `data-atom-start`/`-end` of a code block or formula, which have no per-character mapping),
  refusing when the endpoints live in different scopes (turn vs. frame). `anchoredRange` then gives
  the range an expansion would take: inside one text node as selected (`text`); a run of siblings
  in one phrasing parent, with an edge inside bold or a link widened over that element (`inline`);
  or one whole code block, formula or inline code span (`atom`). It refuses a selection across
  blocks or table cells, and one cutting a text node whose rendered text is not its source slice
  (escapes, quote markers), where DOM offsets would be wrong. `validateInsertion` must accept it
  too: non-empty, in bounds, not crossing a block boundary (`atomic` targets skip this line-based
  check, as a code block may hold blank lines), and not overlapping an existing expansion (nesting
  must target the parent frame explicitly). No `Range` objects survive into React state.
- **`originalText` may hold markdown.** A pill or frame header renders it with
  `<Markdown anchored={false}>`, which omits `data-src`/`data-atom-*`: offsets there would be
  relative to the snippet, so it must never look like a selection target. Code and formulas stay
  visible above their answer (`frame-source`); plain words are replaced by it as before.
- **A range can hold several expansions and shows one at a time.** The exact same range is not a
  conflict in `validateInsertion`; any partial overlap still is. `insertExpansion` and
  `setExpansionFolded(…, false)` fold the others on that range, `prepareMarkdownTree` splices only
  `activeExpansion`, and `Markdown` hands `renderExpansion` the whole group. With several answers,
  the pill and the frame's "N answers" button open a list (`ContextMenu` `items`). Right-clicking a
  pill ("Ask another…") adds another answer; regenerate replaces one in place. The frame itself has
  no "Ask…" button (seldom used, as on canvas cards).
- **On the boards a term may hold terms expanded before (T120: "I can't expand a selection that
  strictly contains another expanded term").** The boards pass `nestExpansions` to
  `useExpansionContextMenu`, so a target carries `nest` and `validateInsertion` accepts a range
  that strictly contains siblings (cutting or sitting inside one is still refused). The chat's
  inline frames replace their words, so it leaves this off. `visibleExpansions` splices only the
  outer term; `Markdown` hands `renderExpansion` the terms `inside` it (`expansionsInside`, offsets
  into its `originalText`), and `TermText` draws them in the term through the same
  `renderExpansion`, so each opens its own card (`ownPress` keeps the outer one from acting too).
  A board term's words have no `data-src`: a selection edge in a term counts as the outermost
  term's edge (`data-term-start`/`-end`, `outermostTerm`), and the target is then checked against
  its source slice.
- **Removing an answer is an undo step, as deleting is on the canvas.** `dismissExpansion` in
  `useChatStreaming` takes the subtree out with `takeExpansionFromTurns` (a dropped stream ends as
  interrupted) and keeps it on a stack per open conversation, in memory only; Ctrl/Cmd+Z
  (`useUndoKeys`, chat and look-up, not inside a text field) puts it back with
  `restoreExpansionInTurns`, which refuses once its text changed or a newer expansion overlaps, and
  Shift or Y removes it again. The Remove confirmation for nested answers says Ctrl+Z works, as the
  canvas's does. Regenerate and edit are still not undoable.
- **Regenerating or removing a frame stops its streams first.** `discardExpandsForExpansions` drops
  the node and its subtree from the request book, and `restartExpansion` clears `children` with the
  answer, since their offsets point into the old text. The UI confirms when nested frames would go.
- **An expansion is a follow-up that branches from its turn, plus its own features.**
  `buildExpandRequest` sends exactly what a follow-up at that point would (`serializeForChat`: system
  prompt, screen context, every earlier turn with its images), then the turn, each ancestor of a nested
  selection as a question/answer pair, and the instruction. Keep that prefix identical, because it is what
  a provider's prompt cache reuses. `chat-expand` matches `chat-send` in main too: `fitImagesToSupport`,
  `memoryAgentFor`, `applyContextBudget`. Being a branch, it never enters the history of later turns or of
  sibling expansions. Its own features are the anchor, the define/explain instruction
  (`isTermSelection`); like every answer it chooses its own length. Anything added to follow-ups should reach it as well.
- **A frame says when its term was expanded before.** An open `ExpansionFrame` asks the optional
  `ExpansionHistoryContext` (`useEarlierExpansion`) once per id and term; only the desktop chat view
  provides it (`useExpansionHistory` in `App`), so the look-up popup, the canvas and the extension show
  nothing extra. Terms compare by `expansionTermKey`. It looks earlier in the open conversation first
  (`earlierExpansionOfTerm`, never another answer on the frame's own range, which "N answers" lists),
  then through `conversation-search` and `conversation-load`, reading at most 8 results and caching per
  term while the conversation is open. The earlier answer shows display-only (`anchored={false}`),
  with Open for another conversation. Nothing is stored.
- **The Explored view maps every expanded term.** It reads every conversation through
  `conversation-list`/`conversation-load` each time it opens (`loadExploredConversations`, 4 at a
  time, keeping only the expansions), and `buildExpansionMap` groups finished expansions by
  `expansionTermKey`: how often, in which conversations, and which terms were expanded inside which
  answers (`ledTo`/`cameFrom`, through any passage between them). Repeats come first. Opening a
  place goes through the same path as a search result, with the term as the find query, so a chat
  or look-up opens at it; a canvas opens at the term's card (`TermPlace.expansionId`, the newest
  there, handed to `CanvasView`'s `focusExpansion` once main answers `conversation-open`, then
  `focusCard`). Nothing is stored and no IPC was added.
- **Every expand goes through the expand field, then `submit`** (T84, _Convenient Interaction of
  Canvas_: the presets are gone except the custom question). The context menu's Expand…, the
  selection bar's Expand and Ctrl/Cmd+E all open `ExpandPrompt` on the selection; a typed question
  is the expansion's `prompt`, and Enter on the field left blank sends none, so the answer gets the
  plain define/explain instruction. There is no Ctrl/Cmd+Shift+E, no Ask… and no one-click
  questions, here or in the extension (whose `expand` command opens the same field). They resolve
  and validate the same way.
- **Cross-frame selections disable Expand.** A selection spanning an expansion boundary
  overlaps that expansion's source range, which `validateInsertion` refuses; the menu item
  renders disabled. The same function is shared by the menu (preview) and `expand()`
  (commit), so they cannot disagree.
- **Legacy conversations migrate at the load boundary.** `loadConversation` in
  `conversations.ts` runs `migrateConversationRecord`; turns carrying the old
  `ExpandableSegment[]` tree are rebuilt into `{ content, expansions }` (flattened text —
  the old renderer had already stripped markdown). Nothing in the renderer knows about
  segments.
- **The expand field** is `ExpandPrompt`. In the chat, the look-up popup and the free canvas it floats at the
  right-click position or under the selection, or below the frame for Edit; on the linear board a new
  expansion's question is written in place, as the card it will become (`inPlace`, see `packages/ui/AGENTS.md`). Edit on a frame or card changes the question and answers again in place (`editExpansion`, `editCard`),
  dropping nested expansions like Regenerate; blanking it returns to the plain instruction. On submit, a non-blank prompt replaces the
  define/explain instruction via `buildExpandPromptedInstruction` in `prompts.ts` (`EXPAND_DEFAULT_PROMPT`
  only stands in for a blank one there), and a non-blank prompt is shown on the frame;
  a folded pill keeps it only as a tooltip.

#### More Details

Refer to `apps/desktop/docs/architecture.md` for more details.

### Coding Style Guidelines

These rules apply to all `.ts` and `.tsx` files. Linting and formatting are enforced
by ESLint + Prettier — the rules below document patterns that lint can't catch.

#### Prettier (enforced by `.prettierrc.yaml`)

- Single quotes
- No semicolons
- `printWidth: 100`
- `trailingComma: none`

#### TypeScript

- Prefer explicit types on **exported function signatures** and on union/string-literal return
  types. Let locals be inferred where obvious.
- **No `eslint-disable` unless truly warranted.** The repo already disables
  `@typescript-eslint/no-explicit-any` on one line (the tesseract.js worker) — that's a
  pattern to copy if a third-party API is untyped, rather than scattering `any` around.
- Use `import type` for type-only imports. See `lookup/handlers.ts:1` importing
  `LookupSession` from `./state`, or `index.ts:14` importing `ProviderMessage` from
  `./provider` for the pattern.

#### Comments

- **Sparse, purposeful.** Do not add comments that restate the code.
- Use `/* ---- Section ---- */` dividers in main-process files (see `index.ts`, `config.ts`).
- JSDoc only where the function's contract is non-obvious or for IPC handler documentation
  (see `lookup/handlers.ts` `handleLookupAsk`/`handleLookupExpand` — though those were
  deleted, their doc style is the template).

#### Function ordering (C-style)

In any file containing multiple functions or blocks, order them so that **callees appear
before callers**. When a caller invokes multiple callees in sequence, order those parallel
callees in a **logical and sequential** order.

#### Imports

- Named imports (not `import *`).
- Grouped loosely by source: Node builtins first, then npm packages, then project modules.
- Use `import type` for type-only imports (see above).

#### Error handling

- Main-process async functions return cleanly structured error information to the renderer.
  Examples:
- `{ success, error }` from IPC handlers
- Sentinel error classes: `NoApiKeyError`, `UnsupportedProviderError`,
  `RoleUnassignedError` for provider dispatch
- Don't `console.log` errors that the user should see; surface them to a window.
- IPC payloads use `Array<{ role: string; content: string }` and
  `{ success: boolean; response?: string; error?: string }` — mirror these in both the
  preload (`index.ts`/`index.d.ts`) and the renderer.

#### React (renderer)

- File extension `.tsx`. Components are function components returning `React.JSX.Element`
  (see `App.tsx`). No prop types file — inline `type` aliases.
- Styling is plain CSS in `assets/`, using the `:root` CSS variables documented in
  `docs/architecture.md` (section 7). Do not introduce CSS-in-JS or Tailwind without discussion.
  Reuse `.btn` and `.field` from `base.css` rather than hand-rolling a button or input style.
- Keep the renderer thin: it talks only to `window.api`. Privileged work belongs in the
  main process.
