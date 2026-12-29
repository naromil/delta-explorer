# The free board (`@delta/ui/canvas`, `FreeCanvasView`)

The canvas of v0.10.1, brought back beside the linear board (T100): cards are drawn, moved, sized,
joined and framed by hand on a plane that pans and zooms. The desktop calls it Canvas and the linear
board Chat; the extension shows only the linear one. Read `packages/ui/AGENTS.md` first: the open
document, undo, links that send context, sources, the cards the model adds, streaming and fitting
heights are the same for both boards, and are described there. This guide holds what only the free
board does.

**Shared with the linear board** (in `ui/canvas/`): `useCanvas` and `useCanvasLayout`, `CanvasDraft`,
`CanvasOutline`, `CanvasTitleBar`, `card-parts.tsx`, `card-content.ts`, `board-helpers.ts`, the link
and history menus, and `canvas.css` (rules for one board alone are scoped: `.is-linear` on the linear
surface). A change to any of these shows on both boards.

**Its own** (here): `FreeCanvasView` (gestures, drawing, the composer, menus), the card, note, frame
and connection views, the tool rail, selection bar, map, shortcuts list, keys, navigation and the
wheel. In core: `canvas-tidy.ts`, `canvas-straighten.ts`, the arranging half of `canvas-arrange.ts` and
`settleSpawns` in `canvas-spawn.ts`.

**What it keeps from v0.10.1 where the linear board went another way**

- Sizes are set by hand: cards and the draft have a resize handle, and Alt+Shift+arrows (Alt+arrows
  in the draft) resize by steps. There are no width presets. A click puts a card down at
  `FREE_MESSAGE_SIZE`. The height still follows the answer, as on the linear board.
- **A card's size is the length of its answer** (T149; the user, 2026-12-23: "carry back the strict word
  limit that suits the card size"). `estimateWords` (`shared/card-words.ts`) mirrors the card's styles
  in `canvas.css`, `cardText` (`ui/lib/card-text.ts`) measures the font at the chosen text size, and
  `buildCardWordsInstruction` states the number on the message being answered, never on a stored turn.
  The rectangle being drawn and the draft show it (`≈ 165 words`). A length chosen for the answer
  (Alt+1–3, Settings, or the model's for a card it adds) goes before it. What counts is
  `drawnHeight`, the height the user gave the card, not the one it was fitted to: otherwise asking
  again after a short answer would ask for another as short, and the guidance pass would replay
  the question with another number than the answer had. A follow-up beside a card starts with that
  height too (`answerRoom`). Prose fills the drawn card to about 7%;
  answers full of lists need more, and the card grows.
- An expansion is asked in the expand field and then given its rectangle by drawing or a click.
- Regenerate (Shift+R) and collapsing to the title stay on the card.

What came to answers since v0.10.1 is here too: titles, Transform, answer lengths, dropped materials,
pictures in questions (T147) and the note-taking line.

## Conventions

- **Select is the default tool; a press decides by where it lands.** On a title it selects and can
  drag, in a body it selects text (a plain click selects the card, `handleCardClick`), on empty space it
  starts a marquee. A press that never travels `DRAG_START_PX` is a click. Double clicks are counted by
  hand (`isDoublePress`), because a claimed press captures the pointer and `dblclick` would reach the
  surface; the press that opens an editor must then cancel its own `mousedown`, or focus leaves the
  editor and closes it. The selection bar sits at the bottom because at the top it covered the title
  bars of the cards a Fit puts there.
- **Tidying straightens attached cards and arranges everything else.** The unit is a block: cards attached
  by a shared side, or a frame and its contents. `straightenBlocks` moves cards inside a block only to line
  edges up, never resizing them or giving up a session seam, and drops a result no cleaner than what
  stands; a block with a frame is left alone. Parent-child relationships (`parentId`, `hostId`) between
  blocks form a family, drawn as trees (`layOutFamily`): every child stays on the side of its parent it
  stood on (`directionOf`, in half-size units, down on a tie), children on one side stack in the order
  they stood, centred on the parent, and `placeSide` keeps them far enough out that a second tidy reads
  the same sides and changes nothing. Families are packed by bounding box with `FAMILY_GAP` around them. Drawn links and asked-about lines
  never join anything: `orderBoxes` keeps their families adjacent and swaps positions while that lowers
  crossings, then lines over other cards, then total line length. Lines do not route around cards. When
  nothing would move it returns `{ ok: false }` and the view says so.
- **A note is a card, a frame and a connection are not.** A note (`kind: 'note'`) stands on the plane
  like any card, so it snaps, joins and may overlap, but holds no turn, so it continues no session
  (`continuationCandidates`) and curator passes never see it: note edits save with `touchContent: false`.
  A blank note never reaches the document (`noteDraft`). Frames sit under the cards and are no obstacle;
  only the title and corner take the pointer, so a marquee can start inside one. Membership is
  geometric and read when a frame moves. Removing a frame keeps its cards. `layout.frames` and
  `layout.links` are always arrays after `normalizeCanvasLayout`; older records read as empty.
- **The composer attaches context before anything exists.** `Draft.context` holds pending links;
  `ask` turns them into real ones. A context link is drawn dashed. Dragging a card, a note or a card's `+` onto the draft links it
  (`overDraft`, `linkToDraft`), and everything selected goes along; a dragged card then returns to
  where it stood. A text box is an ordinary note dragged there. Links further up the branch show as
  inherited chips. A draft cannot send while a linked answer is streaming.
- **A `+` is a click or a drag.** It claims the press (`extend` gesture), so its `onClick` is only the
  keyboard's. A click continues on that side, lined up with the card along the join and of the usual
  message size across it (`successorSize`, T67; a page is followed by a usual-size message). Let go in open space and an `unheld` draw follows the
  pointer from there until the next click (`handleSizingPress` takes that press before a card's own
  handlers), and the draft continues that card wherever it stands; no travel gives the default size.
- **A draft resizes from the corner away from its parent** (`draftGrowth`, `resizeDraftRect`), by
  drag or Alt+arrows, and may grow over other cards. Standing cards resize with Alt+Shift+arrows
  (`resizeSelection`, right/down grow, left/up shrink, from their free sides); both key steps are
  `resizeKeyStep`, two spaces between the dots as they show at the current zoom. Resizing fixes the dimension it changed (`withDraftRect`), so the answer keeps it.
- **Far out, a card is its face** (T80). Zooming out across `FAR_FADE_BAND` (`far-face.ts`, centred
  on `FAR_ZOOM`) `paintViewport` sets `data-lod` (`fade`, then `far`) and `--canvas-far` frame by
  frame, in `farFade`'s steps: the answer fades out over the band's first half and
  `.canvas-card-lod` in over its second, so the two never show through each other. The face is the answer's
  guidance-pass title (T83) sized to fill the card (`titleFontSize` → `--face-fit`, with a legible floor and
  the lines that fit worked out in CSS from `--face-h`), or its title bar's text scaled against the zoom when
  there is no title yet or the card is collapsed. With faces showing, the open finished cards on screen
  that have no title are named once through `host.titleAnswer` (`cardsToTitle`, #157). A titled card's
  title bar shows the title, with the question as the body's first line (`.canvas-card-question`). Below `FAR_ZOOM` the surface also gets `data-far` at
  rest, which gives the face the pointer. Under a whole face (`data-lod='far'`) the header and body are
  `visibility: hidden`, never `display: none`, because a card finishing out there still measures its
  answer. `.canvas-card-body` has `scrollbar-gutter: stable`: without it a fitted answer can wrap one
  line longer under the scrollbar it had, and so keep the scrollbar.
- **Collapsing goes through `resizeCard`** (`setCardCollapsed`), so what is joined below follows.
  `collapsedFrom` is the height to return to, and anything sizing from a card (`openCardSize`) must use
  that, not `rect.h`. Regenerate
  reopens first. A collapsed card is not fitted and keeps its unfixed dimensions.
- **The plane moves outside React.** Wheel zoom, wheel pan, drag pan and arrow keys go through
  `createViewportMotion`: frames ease with `chaseViewport` and are painted directly, with the layer
  promoted (`data-moving`), and `setViewport` runs once the view rests. So `viewportRef` is the live
  value and `viewport` can lag; `claimPress` and `glideTo` call `settle()` before relying on it. The
  transform and grid are never React style props (`paintViewport`), and `--canvas-zoom` changes only
  at rest because every card inherits it. A `glideTo` eases by CSS instead, so the surface transitions
  its dots (`is-animating`) with the same timing as the world, or they would jump ahead of the cards.
- **A drag moves what was chosen; touching cards are joined when resizing.** A plain drag
  or nudge moves only the selection. Shift+drag moves the card with all its descendants
  (`cascadeCardIds`: continuations and expansions, wherever they stand), but not a card that only
  touches it (T54); align, tidy and duplicate still treat cards joined by a shared side
  (`movingCardIds`) as one block. Since Shift also adds to a selection, a Shift press only toggles once it is let go without
  travelling (`shiftPress`). Resizing (`resizeCard`) carries the cards beyond the moved edge both
  ways, plus anything joined only through them (`edgeFollowers`); a card also joined by another route
  keeps its place. Joined cards never land on each other: a resize pushes one it reaches, and shrinking
  stops where a follower can come back no further. Anything not joined stays where it is, so the card
  may end up over it. Every resize, by the handle, by key or by fitting (`from: 'free'`), moves on
  each axis the side with nothing joined to it, so what is joined stays put; when both sides are
  joined, the side joined to the card's parent stays and the other moves (T56); and the right or
  bottom when both are free, or both joined with no parent on either (`resizesFromNear` mirrors the rectangles and resizes the far
  edge). The handle sits on that corner (`resizeCorner`, `data-corner`), as a draft's sits on the
  corner away from its parent. Collapsing still keeps the title in place.
- **Cards may overlap wherever the user puts them; nothing automatic covers one.** Drawing, dragging,
  nudging, resizing, arranging and undo never refuse a landing. Placement nobody aimed still looks for
  open space (`adjacentSlot`, `rectClearOf`), and a change of size nobody aimed (answer fitting, reopening
  a collapsed card) goes through `resizeCardKeepingClear`, which treats every card as a manual resize
  treats joined ones, leaving pairs that already overlapped alone. A drawn rectangle overlapping a card without sharing a side starts a new session.
- **The pile is `layout.stack`, not the order of `layout.cards`.** That order means age (newest
  continuation, the card Enter continues) and sets the DOM order, and moving a node would lose its
  scroll, focus and text selection, so cards never reorder: `cardStackRanks` turns the stack into an
  inline `z-index`. Cards the stack does not name sit above those it does, so a new card needs no
  bookkeeping. A press (`raisePressedCard`), a
  selection or a move calls `raiseCards`, which does nothing unless something actually covers the card,
  so a plain click saves nothing. Hit tests use `cardAtPoint`, which reads the stack. Anything meant to
  sit above every card uses a z-index from 100000 (see `canvas.css`); a seam under a third card is left out.
- **Sides are sessions.** Drawing with a side against a card (`continuationParent`, snapped by
  `snapEdges`) continues it; anywhere else starts a new session. A click without travel draws the
  default size away from a card whose edge it lies on (`clickRectAt`), right and down otherwise. A rectangle touching several cards
  continues one only (`continuationCandidates`, newest first) and sends only that history; the
  drawing highlights it (`is-continued`) and the draft's "Continues" picker can switch to another
  candidate or to a new session. Alt+drag pulls a card off its parent and neighbours, bringing the descendants attached
  to it (`pulledOutCardIds`; one reached by a link stays) and leaving its session history (`parentId`) intact.
- **The draft is the canvas's composer, and the viewport follows it like a pinned chat.** Sending
  closes it; the next one opens on request (Enter continues the card just sent, or a card's `+`), kept
  against its parent through `Draft.side` as the card grows or moves; it cannot send while the answer
  it continues is streaming or failed.
  `followRef` keeps the draft and its parent on screen (or just the draft, under the answer's newest
  lines, when both do not fit); any manual pan, wheel or zoom lets go, typing in the draft or "Back
  to your question" re-pins. A streaming card body sticks to its newest line (`nextPinned`).
- **A session always shows between its cards.** `canvasContinuations` gives each continuation, and each expansion touching its host, one
  mark pointing from the earlier card to the later one: on the boundary they share (`seam`) when they
  touch, otherwise a link. Touching alone joins cards but says nothing about history, so a boundary
  with no mark is two cards merely placed together, and a card joined to its parent only through a
  third card still gets a link. A `+` shows wherever it has open space to sit (`continueHandleBlocked`), since a drag can place the next message even when a click has no room beside the card. A card lying under the `+`'s own card only counts where it shows beyond that card's edge.
- **Canvas is keyboard-drivable.** Cards are focusable: arrows move to `nearestCardInDirection`,
  Enter/Shift+Enter continue below/right, Esc stops its answer while it streams (as Esc does in
  chat; the card's Stop says so; `stopAnswer` in the board's Esc order, after a drag, the shortcut
  list, a placement or a draft is let go), B goes back (`sourceCardId`; an expansion returns to the whole
  card holding its term, flashed and scrolled into view, by `revealWholeCard`, which never zooms out
  so far that cards become titles), E edits, Delete deletes, PgUp/PgDn scroll. With no card
  focused, Enter opens the composer, N a new session, arrows pan, +/−/0 zoom, `?` lists them all.
  Clicking a link travels to its farther end. Focus never scrolls the plane: drafts and editors
  focus with `preventScroll`, and the surface resets any scroll a focus causes; only the viewport
  moves it.
- **Canvas gestures cancel `mousedown`, never `pointerdown`.** Cancelling `pointerdown` suppresses the
  `mousedown` that `ContextMenu` and `ExpandPrompt` use to notice an outside click, so they would stay
  open. `claimPress` marks the press, and `handleSurfaceMouseDown` cancels it and releases focus.
- **A right drag pans and a right click opens a menu, on every platform.** `contextmenu` fires on press
  on Linux and macOS and on release on Windows, so `createRightDrag` (`ui/canvas/free/right-drag.ts`) holds it from a capture handler and
  decides at release: after a drag it is dropped, otherwise it is dispatched again on what was pressed,
  so the card, frame, link, text and plane menus need no knowledge of this. The pointer is captured only
  once the press becomes a drag, since capture would retarget the menu.
- **Canvas expansions are `ExpansionNode`s shown as cards.** `useExpansionContextMenu` chooses the
  term, then `FreeCanvasView` holds it as `Placing` until a rectangle is drawn or clicked. The term stays in
  `ExpansionNode`; the card is a card like any other, wherever it is drawn or dropped, even over its
  host, and `CanvasLinks` draws the link from the term, under the cards and faintly over them so it never strikes through text. The faint copy
  is left out when a card higher in the pile hides either end of the line (`isCoveredAt`), and the whole line when that card is
  the line's own other end, as with a small card lying behind its parent; session links and connections follow the same rule (`reachOf`). Offsets are
  measured relative to the scaled `.canvas-card-surface`, which stays correct mid-animation.
  `folded` has no meaning on a canvas. Nothing depends on a card lying inside another: `normalizeCanvasLayout` drops the `inset` flag older canvases stored. A wrapped term's link starts at the middle of its longest line
  (`termPoint`), since the middle of its bounding box can be empty space.
- **The map follows the viewport without rendering.** `paintViewport` calls `CanvasMinimap.paint`, which
  sets the SVG `viewBox` and view rectangle directly. The `viewBox` is held still during a drag on the
  map, or the map would slide from under the pointer. Whether it is open is the one thing kept in
  `localStorage`, as a per-viewer convenience.
- **A passage can be linked like a card.** On the canvas the selection bar's Link… makes a context
  link with `quote`: it joins an open composer as a chip, otherwise the next click picks the card that
  receives it. `contextExcerpts` sends only the passage, as a `<quote>`, even when its card is in the
  history, and each passage counts once beside any whole-card link from the same source.
