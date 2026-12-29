# The canvas (`@delta/ui/canvas`)

The infinite canvas of answer rectangles, rendered by both apps: the desktop's canvas view and the
extension's canvas page. Read the root `AGENTS.md` first for commands, critical rules and style;
this guide holds what is particular to the canvas. Paths follow the root guide: `ui/<path>` is
`packages/ui/src/<path>`, `shared/<module>` is `packages/core/src/<module>.ts`, and `main/…` is the
desktop's main process. A change here ships in both apps, so test it in both (see
`apps/extension/AGENTS.md` for driving Firefox).

There are two boards over one document (T100). `CanvasView` is the linear board, the desktop's Chat and
the extension's canvas, and what this guide describes; `FreeCanvasView` is the free canvas of v0.10.1,
the desktop's Canvas, with its own guide in `src/canvas/free/AGENTS.md`.

## Files

| File                                   | Role                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `ui/canvas/useCanvas.ts`               | The open canvas: loading, saving, undo, streams and the cards the model adds; lives in the app's root                    |
| `ui/canvas/canvas-state.ts`            | What the hook holds (`CanvasDoc`, `CanvasMeta`) and returns (`CanvasState`), `allocateTurnId`, helpers                   |
| `ui/canvas/useCanvasLayout.ts`         | Layout edits: widths, raising, notes, an expansion's side, links, colour, collapsing, duplicating                        |
| `ui/canvas/CanvasView.tsx`             | `CanvasBoard`: the linear canvas: reading, the composer, card actions, menus and what is on screen                       |
| `ui/canvas/useLinearView.ts`           | The main card, the branch on at each fork, unfolded and folded levels, measured term heights; `linearLayout` around them |
| `ui/canvas/CanvasTreeView.tsx`         | The tree view: every card as a tree, expansions smaller beside their card (`canvasTree`)                                 |
| `ui/canvas/board-model.ts`             | The board's types (`Draft`, `CanvasNotice`) and its limits and wording                                                   |
| `ui/canvas/useBoardNavigation.ts`      | Jumps between cards: each makes its card the main card, back to a term, links, flashes                                   |
| `ui/canvas/useBoardSurface.ts`         | The wheel on the plane (`useWheelOnPlane`: up and down, Ctrl out to the tree) and focus that never scrolls it            |
| `ui/canvas/useBoardNotice.ts`          | The passing notice on the hint line                                                                                      |
| `ui/canvas/CanvasChrome.tsx`           | The title bar, view bar (Tree, ?), empty canvas welcome and hint line                                                    |
| `ui/canvas/canvas-menus.ts`            | Right-click lists and the history menu                                                                                   |
| `ui/canvas/board-helpers.ts`           | DOM and wording helpers with no state                                                                                    |
| `ui/canvas/Canvas*View.tsx`, `Canvas*` | Cards, notes, links, the draft, outline and shortcuts                                                                    |
| `ui/canvas/useCanvasKeyboard.ts`       | Board-wide keys and paste; `handleReadingKey` (↑/↓, ←/→, Home/End, PgUp/PgDn) for the board and a focused card alike     |

## What to touch when

| Task                                  | File(s)                                                                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Where cards stand (the linear layout) | `shared/linear-canvas.ts` (`linearLayout`), `shared/main-thread.ts` (`mainThread`, `chosenSuccessor`, `choicesThrough`)                        |
| Where the view stands                 | `ui/canvas/reading-position.ts`, `aimAt` in `CanvasView.tsx`                                                                                   |
| What the main card is, folding        | `ui/canvas/useLinearView.ts`, `select` in `CanvasView.tsx`                                                                                     |
| The tree view                         | `shared/linear-canvas.ts` (`canvasTree`), `ui/canvas/CanvasTreeView.tsx`, `canvas-tree*` rules in `canvas.css`                                 |
| Canvas card size                      | `shared/canvas.ts` (`fitCardToAnswer`, `CARD_WIDTHS`), measured by `cardHeightAt` in `board-helpers.ts`                                        |
| Canvas card buttons                   | `ui/canvas/CanvasCardView.tsx`, `ui/canvas/useCanvas.ts` (`regenerateCard`, `editCard`)                                                        |
| Canvas streaming and saving           | `ui/canvas/useCanvas.ts`                                                                                                                       |
| Cards the model adds (canvas tools)   | `main/canvas-tools.ts`, `shared/canvas-spawn.ts`, `card` in `useCanvas.ts`'s listener, `buildCanvasToolInstructions`                           |
| Canvas composer, follow, links        | `ui/canvas/CanvasView.tsx`                                                                                                                     |
| Canvas session links                  | `shared/canvas.ts` (`canvasContinuations`) + `ui/canvas/CanvasLinks.tsx` (`quietIds`)                                                          |
| Canvas keys                           | `ui/canvas/useCanvasKeyboard.ts` + `CanvasShortcuts.tsx` (the list); a focused card's own keys in `handleCardKeyDown`, its E in `card-keys.ts` |
| Expanding on the canvas               | `expandSelection`, `sideNow` in `CanvasView.tsx`; the field: `ExpandPrompt.tsx` (`ExpandUnder`)                                                |
| Length and width of a new card        | `LengthPicker.tsx`, `ANSWER_LENGTH_STEPS` in `shared/answer-length.ts`, `cardWidthForAnswerLength` in `shared/canvas.ts`                       |
| Canvas undo                           | `shared/canvas-history.ts`, `recorded` in `ui/canvas/useCanvas.ts`                                                                             |
| Canvas notes, connections             | `shared/canvas.ts` (types, `normalizeCanvasLayout`), `ui/canvas/useCanvasLayout.ts`, `CanvasNoteView`, `CanvasLinks`                           |
| Asking about selected cards           | `shared/canvas-selection.ts` (`sourceExcerpts`), `shared/prompts.ts` (`buildCanvasSourcesNote`)                                                |
| Canvas outline and search             | `CanvasOutline.tsx`, `shared/canvas-outline.ts`                                                                                                |
| Context links, composer attachments   | `shared/canvas-context.ts`, `shared/prompts.ts` (`buildCanvasContextNote`), `CanvasDraft.tsx`, `linkMenuItems`                                 |

## Conventions

- **A canvas belongs to one board at a time (T100).** `layout.board` is `'free'` for the free one and
  absent for the linear one, so every canvas saved before opens as a chat. The desktop holds one
  `useCanvas` per board (`options.board`, `options.noun`); `openCanvas` refuses a record of the other
  board, so no record is ever written by two hooks. The history menu's "Open as a canvas" / "Open as
  a chat" (`offerOtherBoard`) goes through `moveToOtherBoard`: refused while an answer is written,
  else the layout is converted and saved, this hook starts a new one, and `conversation-open` opens it
  on the other board. `toLinearBoard` (`shared/canvas-board.ts`) takes along where each card stood
  (`layout.places`), as reading a canvas as a thread moves and sizes its cards; `toFreeBoard` puts
  them back exactly there and stands what was asked in the chat beside the card it hangs from. A
  canvas that was never on the free board keeps its places too, unless cards lie over each other:
  it spreads them by the thread and tidies them. A rewrite under way refuses the move as an answer
  does.
- **The interface calls it by `canvas.noun`**: "chat" on the desktop's linear board, else "canvas".
  Never write either word into a string both boards show.

- **The canvas is linear (T89, _Convenient Interaction of Canvas_: "downgrade linearly").** Where
  a card stands is never stored: `linearLayout` (core) derives it from the tree of cards and what is
  being read, and the board draws `viewCards`, the cards carrying their laid-out rectangles. Stored
  rectangles keep only the width (a preset) and the fitted height; their x and y are left as they
  were, so an old free canvas is read from its tree and nothing is lost on disk. There is no drawing,
  dragging, resizing by hand, snapping, tidying, frames, map, marquee or multi-select (#166).
- **The main card is the one read, and the thread runs through it.** Selecting a card (a click, a
  jump, ↑/↓, a new card) makes it the main card (`setMain`, #158), and `choicesThrough` switches on
  every fork above it. The thread (`mainThread`) is every card it hangs from up to its session's start,
  through expansions too, then the switched-on successor of each card after it: the one chosen, else
  the newest the user asked. A branch the model added (`spawned`) waits beside the card until it is
  switched on (#170). The thread runs down one centred column (`THREAD_GAP`). A narrow view shifts the column
  only as far as it takes to show the titles beside it, or, where even a visual shown whole does not fit,
  as far as the card being read leaves room (`columnCentre`). When the main card goes (deleted, or its
  asking undone), the nearest card above it that is left is read.
- **The view never moves under the reader (T96).** The thread is one page with one beginning, so
  nothing recentres on a card's start except a jump the user made. `reading-position.ts` holds every
  rule, and the board moves down the plane only through it. When the layout changes, the view moves
  with the card in the middle of it (`readerShift`), so its text stays put. A new main card then asks
  for one of three things (`ViewAim`, set by `aimAt`): `jump` (↑/↓, Home/End, the outline, a link,
  the tree, Alt+←/→, 0) goes to the card, below the title bar; `open` (a title clicked or switched to,
  a new card, an answer asked again) shows its start no lower than a third down the view; `stay`
  (a click on an open card, a deletion, Esc from the composer, B back to a term) moves only when the
  card would be off screen. An answer being written is never followed, its body never scrolls inside
  the card, and its height is not eased, or the text would shift against its title at every chunk.
  Scrolling is held to the cards (`scrolledView`). A new path that changes the main card names its
  aim; never glide to a card's top from anywhere else.
- **Everything off the thread is a title, beside the card it hangs from.** A fork's other branches
  stand as title bars at the height of the branch switched on, older on the left and newer on the
  right; a card's expansions stand on their `side` at the height of their term (`useLinearView`
  measures each term's offset in its host, `anchors`), sorted and padded down a column when they
  crowd; a visual the model drew (`visual`, laid out as an expansion) is shown whole beside the main
  card, and so is an expansion whose whole answer is a visual (`visualExpansionIds`, read from the
  answer and never stored: one diagram block and at most a caption). Only the thread and its direct children are laid out; a card with more hanging from it shows
  `+N`, and Ctrl+click, or Space on the focused card, shows or folds its next level (`toggleFold`: `opened` for titles, `closed` for
  thread cards). A title is `face: 'title'` on the card view (`is-title`, styled like a collapsed card,
  its buttons hidden); a branch looks square and dashed, an expansion tinted and round.
- **An expansion being read lies over its host.** When the thread passes from a card into one of its
  expansions, the expansion lies over that card from the line under its term (`over`, #167 A), the rest
  of the plane a layer behind (T94, `LinearItem.behind`): every layer keeps the whole flow it had while
  it was read, dimmed level by level and out of reach but for a click that goes back to it, so going
  deeper moves nothing (_focus_: "the thread behind can be fainted like gray, and their children as
  well").
- **Zooming out is the tree view, not a mode** (`CanvasTreeView`, `canvasTree`). − , the Tree button
  or Ctrl+wheel out ease it in from a larger size: every session's cards as a tree of what continues
  what. An expansion (or visual) stands at its card's level, on the side it has on the board, smaller
  and in its own colour (`--tree-side`); what continues an expansion is an ordinary tree under it.
  `canvasTree` places everything on rows (`TREE_ROW`) so that no line between two cards runs through
  a third; the thread's edges and the main card are marked. The arrows go from node to node
  (`treeStep`: ↑/↓ along the tree). It fits the view when it can be read so (scale ≥ 0.75), else it
  centres on the main card and pans (wheel, drag, or focus; Ctrl+wheel zooms, and zooming in past the
  largest size goes back). A click or Enter on a node reads it. Titles it lacks are asked for then
  (`titleCards`, at most `TREE_TITLE_LIMIT` at once), as for titles shown beside the thread.
- **A switch draws only what changed.** The keypress that switches a branch or opens an expansion
  blocks until React is done, so nothing may redraw every answer: `CanvasCardView` is memoized by
  value (`sameCardProps` in `card-memo.ts`), the board hands it actions that never change and run the
  newest callback (`actionsRef`), and `Markdown` rebuilds for new text, expansions or marks, never for
  a new callback. Answers read before stay drawn off the board in a hidden `Activity` (`keptCards`, at
  most `KEPT_CARDS`), and a resting board draws the ones not read yet, one at a time (`nextToDraw`).
  So a `[data-canvas-card]` in the DOM may be hidden. The cards are drawn in the order of `cards`
  (`cardsToDraw`): one React moves in the page starts its motion over and takes the focus again. Time changes in a production build: the dev one
  is about twice as slow.
- **A card is fitted the first time it is shown whole.** Every card shown with `face: 'full'` asks
  for one fit per board (`fittedRef`), so a height drawn by hand on the free canvas follows its answer;
  a card standing as a title waits in `fitCardIds` until it is shown whole, since a title bar cannot be
  measured.
- **A card shown whole stays as tall as what is in it (T144).** `useKeptFit` watches the title bar and
  the answer: the bar gains a label and a count when a card moves beside the thread (an exact fit), and
  a visual's later step may be taller (it only grows, so stepping back moves no card below). So bodies
  on the linear board show no scrollbar, which would flash while a card eases open; pages still do.
  A card collapsed on the free canvas has the height it returns to fitted (`fitCollapsedCard`).
- **A page card belongs to the extension, but its model is shared.** `kind: 'page'` holds a web page's
  text in a user turn (`turnId`, `title`, `url`). It roots every session that continues it:
  `turnsThroughCard` sends it as `buildPageCanvasContextMessage`, and a term expanded on it is asked as
  a fresh expand instruction rather than an ancestor question. It has no source, never fits its
  height, stays single on duplicate, and shows read-only (no edit) with a link to its page.
  Its text expands like an answer (`canExpandTurn`), asked with the page as context, and a blank question
  continuing it asks for a summary.
- **Colour labels are scoped to `.canvas-view`.** A card's menu sets one (Colour…). `[data-color]` sets `--tint`, and a note and the outline each
  give `--tint` a default in a rule of their own, so the colour rules carry the extra class to win over those defaults.
- **A note is a card in the thread, a connection is not.** A note (`kind: 'note'`) is written after
  a card (`parentId`, T writes one after the main card, Ctrl+V pastes one) and stands in its thread,
  but holds no turn: `sessionCardIds` walks through it to its card, and a question asked after it gets
  it as a source. Curator passes never see it: note edits save with `touchContent: false`. A blank
  note never reaches the document. Frames from the free canvas stay in `layout.frames` but are not
  drawn. `layout.frames` and `layout.links` are always arrays after `normalizeCanvasLayout`; older
  records read as empty.
- **Undo is patches, because answers keep streaming.** `recorded(label, action)` in `useCanvas` diffs
  by identity around one user action, so everything that edits the document must copy only what it
  edits. `applyCanvasPatch` puts back only what that action changed. A width, an expansion's side,
  colour, notes, connections and delete are undoable; asking, expanding, height fitting and what is
  read or folded (view state, never saved) are not recorded. Retry and edit are not either, and their confirmation still says so. The stacks are
  per open canvas and in memory only. Taking other cards along asks once, in the canvas's own dialog
  (`ConfirmDialog` in `ui/conversation`, never the browser's `confirm`; outside the canvas `confirmAction`), with wording that says Ctrl+Z works; deleting
  only what was explicitly selected asks nothing.
- **Asking about a selection is material, not history.** `card.sources` names the cards, and
  `withCanvasSources` puts their text (`SOURCE_TEXT_LIMIT` each) in the newest user message at request
  time only, so stored turns never carry it. A single top-level answer continues
  instead, as its history is better context. `askedAboutRelations` draws the dashed lines for this, except
  from the card it continues, which already has its mark from `canvasContinuations`.
- **A link can send context, and that context belongs to the branch.** `CanvasLink.context` is
  `'card'` (the start's text) or `'branch'` (everything through the start); without it a link is only
  a drawing. `requestContext` walks the sending card's session (`sessionCardIds`), so a link reaches
  every later card on that branch and asking again, but not sibling branches. It is read at request
  time and put in the newest user message (`withCanvasContext`), so turns never carry it and editing a
  note changes the next request. It stops at one hop, so links cannot cycle. Turns already in the
  history or sent by another link appear once, and the text is capped (`TOTAL_TEXT_LIMIT`) because the
  context budget never trims the newest message. Expansions on the branch receive it too. Links
  added after an answer do not change that answer until it is asked again.
- **The composer attaches context before anything exists.** `Draft.context` holds pending links;
  `ask` turns them into real ones. A context link is drawn dashed. On the free board a card or note
  dragged onto the draft joins it too; here only Link… does. Links further up the branch show as
  inherited chips. A draft cannot send while a linked answer is streaming.
- **The plane moves outside React, and only up and down.** The wheel and PgUp/PgDn go through
  `createViewportMotion` (frames eased with `chaseViewport` and painted directly, `data-moving` on the
  surface), and `setViewport` runs once the view rests; a jump eases by CSS (`glideTo`, `is-animating`),
  which also writes the target into `viewportRef` at once, so a move later in the same frame starts
  from it. The zoom is always 1 (`--canvas-zoom` is 1): the wheel ignores sideways movement, and
  Ctrl+wheel out opens the tree view. The transform is never a React style prop (`paintViewport`).
- **A canvas answer can add cards beside itself.** A canvas card's `chat-send` carries
  `canvas: { explore }`, and main adds `canvas_add_visual` and (when `explore`) `canvas_add_explore`
  to the memory tools (`withCanvasTools`, more steps, limits in `CANVAS_SPAWN_LIMITS`), with
  `buildCanvasToolInstructions`: a small visual may sit inside the answer as a visual block (at
  most one, counted as about 60 words of its length; T47), and larger ones go in cards. The tools only
  report: each call sends `chat-card` to the asking window, and `useCanvas` builds the card. A visual
  card is a finished message card (the title as its question, the model's markdown as its answer); an
  exploration waits until its answer completes (dropped if stopped or failed), then is asked as a
  continuation. Both continue the answering card (`parentId`), are marked `spawned`, and carry
  `relation`. A visual is also marked `visual` and laid out as an expansion of the answer, shown
  whole beside it, on the left until it is moved, while it is the main card, at the `width` the answer
  chose for it (`VISUAL_WIDTHS`, the card presets); an exploration is a branch, a predicted direction that
  waits beside the answer as a title until it is switched on (←/→ or a click; #170), and its title
  says its `relation`. `spawnRect` still gives their size (`spawnRole`). A spawned card gets only the
  visual tool, so branching
  stays one level deep per question. Answering again drops them as it drops any continuation.
  An answer gets at most 2 explorations, and main refuses a question it has already taken for that
  answer. There are no follow-up buttons under an answer: guidance belongs in the text itself (the
  essay "Guided Learning and Exploration"), so a canvas saved with the old `suggestions` loses them at
  load (`soundCard`). Expand on a guidance mark makes its expansion card at once, at the width the
  guidance pass chose (`guidanceCardRect`) and on the side with less in the way (T142), and reads it.
  An expansion's `chat-expand` carries `canvas: { explore: false }`, so it draws as an answer does:
  asked to show something, its answer turns itself into the visual (`EXPANSION_VISUAL_RULE`), and a
  visual it adds hangs from the expansion's card.
  No tools means no cards: a tool-less model or the extension's host (which ignores the flag) answer
  as before. Claude Code reaches the tools over MCP like the memory tools.
  Only the free board's requests say where a card on each side would land (`withSpawnDistances`,
  T57); this board picks sides by its own traffic, so its requests leave that out (T142).
- **On the linear board the model chooses the answer's length; the card's height follows it, the width never** (the
  essays "Word Limit and Model Response" and _Convenient Interaction of Canvas_: "The width are not
  automatic and only manually set … The height is only automatically adjusted and should be
  continuously adjusted as the response stream goes", T85). No request says how long to write unless a length was chosen; on the free board the card's
  size says it (`free/AGENTS.md`). The
  height follows the answer while it streams (a fit per batch of chunks) and once it finishes (first,
  retry, edit), taller or shorter, whatever size the card was drawn or resized to. The width is
  the one the card was given: drawn, a default or `successorSize`; nothing widens it. Widths come in
  presets (T87, `CARD_WIDTHS` 720/560/480/400, T98): new cards start on one (messages 720, expansions 480,
  guidance cards 400/480/560 by size), a branch inherits its parent's width (`successorSize`), and
  Alt+Shift+←/→ steps a selected answer to the next preset (`steppedCardWidth`, from between presets
  too) and refits its height; answers and the draft have no resize handle (#166), notes still do.
  Each preset carries a default length (`defaultAnswerLengthForWidth`: 720 none, 560 detailed, 480
  standard, 400 brief), which the draft, the canvas's expand field (`defaultAnswerLength`) and a guidance
  card start with, one choice with the width in the first two (T142, below). `unfixed`
  now only marks a card not fitted yet, so a card put down `centred` keeps its centre on its first fit
  (`withSizeFixed` drops both).
- **The question opens the card's body from the start** (T98), two lines at most with the rest on a
  click or Enter (`CardQuestion`), so nothing is pushed down when the title arrives. Until then the
  title bar holds one line of it (`is-untitled`). Titles beside the thread narrow from 280 down to
  160 px (`room` in `linearLayout`) so a full-width card keeps them on screen. A visual shown whole gives
  way too, down to 320 px (`MIN_VISUAL_WIDTH`), and shares the room with the titles across from it; the
  stored width stays, and its height is fitted to the width it is shown at. Where there is no room for a
  title across from it, a new expansion opens on its side (`openingSide`), unless no title fits there either
  (the first window, 960 px): the side is kept, and a window is often maximized next.
- **What lies over what is the layout's, not the pile's.** `layout.stack` is still kept and saved,
  but the linear canvas ranks cards itself: an expansion lying over its host above it, the main card
  above the titles beside it (`stackRanks` in `CanvasView`). `layout.cards` keeps its order, which
  means age (the newest successor is the one a fork switches on by default).
- **An answer sizes its card's height as it streams and when it finishes.** `useCanvas` marks a card
  on each chunk batch and when its answer completes normally (not stopped, not failed), and when a
  title arrives, as it may take a second line of the bar (`refitScope`); `CanvasBoard` measures it on screen
  (`cardHeightAt(surface, id)(width)` sets the surface inside the card to a trial width, never the card itself, whose ease
  from a title that would end, and reads the scroll height of a body squeezed to nothing, so margins and tall formulas that escape the text's box are counted, then
  puts it back before paint). `fittedCardSize` keeps the width and fits the height (never under the
  minimum). `fitCardToAnswer` resizes as `resizeCard` does, through `resizeCardKeepingClear`, so
  what is joined stays and nothing is covered, and the card's `unfixed`/`centred` go
  (`withSizeFixed`). An answer that finished in another view fits on return.
- **There is no Regenerate** (T105: "people should use the edit and resend button and make no changes
  to regenerate"): Edit and resend sends the question changed or not, an expansion's blank one too,
  and only a failed card has Retry. Both go through `regenerateCard`, sized by the card's rectangle.
  Like chat it drops what came after: every card in `cascadeCardIds`. Anything that takes other cards
  along, delete included, confirms once (`askConfirm` + `cascadeConfirmation`, shown by
  `ConfirmDialog`); a card nothing depends on deletes at once.
- **An empty board waits, and the first key typed starts the question.** Nothing opens before the user acts
  (user, 2026-12-28: a field already open "is actually counterintuitive"). A character that is no shortcut
  there opens the composer and lands in it (`startTyping` in `useCanvasKeyboard`); `?`, O, N, T and −
  keep their meaning, and Enter opens it blank. The welcome (`CanvasEmpty`) says so.
- **The draft is the canvas's composer, and stands in the thread.** Enter (or the `+` under the main
  card, or a double click on the plane) opens it after the card being read, as wide as that card (a
  branch inherits its width, T87); N opens one alone, a new session; T opens a note draft
  (`Draft.note`). `linearLayout` places it after the card it continues, and that card's other
  successors step aside as older branches. The view keeps it on screen, moving no more than that
  takes (`followRef`), and centres one that starts a thread of its own; a manual scroll lets go. Sending makes the new card the main card. It cannot send while the answer it
  continues is streaming or failed.
- **A question begun is lost only to Esc, Cancel or being sent (Chat).** Reading a card the composer
  would hide, asking elsewhere or expanding a passage leaves it waiting at the card it continues
  (`useComposers`, one a card): that card's `+` is a `⋯`, and Enter there goes on with it. It never comes
  back by itself, since the composer cuts the thread under its card. An expansion's question
  (`useExpansionContextMenu`, one a card) does, once its card is read again, taking neither the focus nor
  the view; expanding another passage of the card carries its words there. The tree view covers both and
  drops neither. Close with `closeDraft`, or go elsewhere with `leaveDraft`, never with `setDraft(null)`. A
  file dropped or pasted meanwhile only joins the conversation's materials, and asks nothing by itself; a
  picture joins the question (`lib/draft-pictures.ts`), is kept with it, and is reason enough to keep it.
  The composer, an expansion's field and a card's question being edited all take them (`useTakesPictures`),
  the one written in last first. A field never sorts mixed files itself: the board does (`BoardFiles`).
- **A session shows between the cards of the thread.** `canvasContinuations` draws a line from each
  card of the thread to the next; titles beside the thread get none (`quietIds` in `CanvasLinks`),
  since their place says what they continue, and a branch the model added writes its `relation` on
  its title instead. An expansion's title gets the line from its term.
- **Canvas is keyboard-drivable** ("We want to add at least one keyboard way of doing every
  operation"). ↑/↓ scroll the view a line (T113; inside a page's card, its text first), Ctrl+↑/↓ step the main card along the thread, ←/→ switch branches at its fork (or the first
  fork below it, or switch on a branch the model added), Home/End go to the thread's ends, PgUp/PgDn
  page the view, 0 recentres, − opens the tree view and + or Esc leaves it, Enter continues the main
  card (Enter on a focused title reads it), Ctrl+E expands the selected words, T writes a note, N a new
  session, 1–9 read the main card's expansions from top to bottom, the left one first at the same height (`numberedSides`; their
  titles carry the number, T106, T112), B goes back (`sourceCardId`; an expansion returns to its term, flashed), E edits, Delete
  deletes, Alt+Shift+←/→ steps the width, Alt+←/→ walks the cards read before. A card's own keys go
  through `handleCardKeyDown`, which falls back to `handleReadingKey`. Focus never scrolls the
  plane: drafts and editors focus with `preventScroll`, and the surface resets any scroll a focus causes.
- **Canvas expansions are `ExpansionNode`s shown as cards, asked in the field and placed by the
  layout.** Ctrl+E (or the selection bar's Expand) opens `ExpandPrompt` in place (_Convenient
  Interaction of Canvas_: "The expansion prompt should be written on place instead of a pop-up
  field"): a card on the plane, where and as wide as the expansion will be, under the last line of the
  passage (`standUnder` measures it, `expandAt` places it, `inPlace` draws it). The host is not
  dimmed until Enter, so it can be read while asking; a question begun stays until Enter, Esc or its
  card is no longer read, a blank one goes with the next press elsewhere. Transform's field still
  floats. Enter makes the card at once (`expandSelection` → `canvas.expand`, which returns the
  `cardId`), stores its `side`, and makes it the main card, so it lies over its host under the term.
- **Nobody chooses a new expansion's side (T142; the essay: "based on the real-time traffics of each
  side").** `sideNow` reads it off the board as the card is made, for the field and for a guidance mark
  alike: `openingSide` (T119) takes the side where a title level with the term has to move down less
  past what already stands there, else the term's half of the card. Afterwards it is the user's:
  a drag, Shift+←/→ or the card's menu.
- **What is dragged looks held (T142; the essay: "it should actually look like being dragged instead of
  jumping instantly").** `useBesideDrag` moves the title with the pointer outside React and publishes
  its place (`HeldCard`), so `CanvasLinks` keeps the term's line on it; the dashed slot glides to the
  side it would land on, and card and line ease in on release.
- **A new card's length and width are one choice (T142; the essay: "users only need to decide the
  length preset among the four, and the width will automatically match").** `LengthPicker` shows it in
  the composer and the expand field as four bars as wide as their cards; Alt+0–3 picks one and Alt+←/→
  steps. The composer's draft holds only the width, and its length is read from it. A finished card's
  width changes alone (Width… in its menu, Alt+Shift+←/→), without asking again. The free board, whose cards are sized by
  hand, keeps the length chip.
  An expansion card from before has no `side`; `expansionSide` reads it from where it stood. The term
  stays in `ExpansionNode`; `CanvasLinks` draws the line from the term, measured relative to the scaled
  `.canvas-card-surface`. `folded` has no meaning on a canvas.
- **A passage can be linked like a card.** On the canvas the selection bar's Link… makes a context
  link with `quote`: it joins an open composer as a chip, otherwise the next click picks the card that
  receives it. `contextExcerpts` sends only the passage, as a `<quote>`, even when its card is in the
  history, and each passage counts once beside any whole-card link from the same source.
