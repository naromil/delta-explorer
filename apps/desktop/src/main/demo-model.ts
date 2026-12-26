/**
 * The demo model (T151): what answers while no model connection exists, so that the app can be tried
 * before one is set up. It is the OpenAI-compatible route with a `fetch` that writes the replies
 * itself, so everything after the network is the real thing: the stream, tool steps, marks,
 * titles, Transform and Stop. The same requests always get the same texts, and nothing leaves the
 * machine. Every text opens with `DEMO_LINE`, so a card never passes for a real answer.
 */
import type { RequestKind } from './request-log'

export const DEMO_MODEL = 'demo'

/** Never dialed: `demoFetch` answers in its place. */
export const DEMO_BASE_URL = 'http://demo.invalid/v1'

const DEMO_LINE =
  '_The demo model answers with fixed texts. Add a model in Settings → Models for real answers._'

interface DemoMark {
  quote: string
  kind: 'gray-area' | 'conflict'
  question: string
  side: 'left' | 'right' | 'below'
  size: 'small' | 'medium' | 'large'
}

interface DemoText {
  title: string
  body: string
  marks: DemoMark[]
  /** A card the answer adds first, on a board that offers the tool. */
  card?: { tool: string; input: Record<string, string> }
}

const TIDES: DemoText = {
  title: 'Why the sea rises twice a day',
  body: `The Moon pulls harder on the side of the Earth that faces it than on the side that faces away. That **difference**, not the pull itself, stretches the oceans into two bulges, one under the Moon and one opposite. As the Earth turns, a coast passes through both, so most places have two high tides a day.

The Sun raises tides as well, a little less than half as strong. The effect falls with the cube of the distance:

$$
\\text{tide} \\propto \\frac{M}{d^3}
$$

| Sun and Moon | Tide | Range |
| --- | --- | --- |
| in line | spring tide | large |
| at right angles | neap tide | small |

All that moving water rubs against the sea floor, which slows the Earth's rotation very slightly.`,
  marks: [
    {
      quote: 'the cube of the distance',
      kind: 'gray-area',
      question: 'Why the cube, when gravity falls with the square?',
      side: 'right',
      size: 'medium'
    },
    {
      quote: "slows the Earth's rotation",
      kind: 'conflict',
      question: 'How do we know how long a day was millions of years ago?',
      side: 'right',
      size: 'medium'
    }
  ],
  card: {
    tool: 'canvas_add_visual',
    input: {
      title: 'Two tides added together',
      content:
        'The height of the sea over two days, in hours. Drag **s**, how strong the Sun is beside the Moon.\n\n```graph\ny = cos(2*pi*x/12.42) + s*cos(2*pi*x/12)\nx: 0 | 48\ny: -2.2 | 2.2\ns: 0 | 1 | 0.46\n```',
      width: 'medium',
      relation: 'shows both tides'
    }
  }
}

const SEARCH: DemoText = {
  title: 'Finding a number by halving the list',
  body: `In a **sorted** list you never have to look at every item. Look at the middle one: if it is too small, the answer can only be to its right, and half of the list is gone.

\`\`\`python
def find(items, wanted):
    low, high = 0, len(items) - 1
    while low <= high:
        middle = (low + high) // 2
        if items[middle] == wanted:
            return middle
        if items[middle] < wanted:
            low = middle + 1
        else:
            high = middle - 1
    return None
\`\`\`

Looking for 9:

\`\`\`trace
[The middle is 4: too small]
1 3 4* 7 9 12
[Go on in the right half, where the middle is 9]
_ _ _ 7 9* 12
\`\`\`

1. Every step halves what is left.
2. A million items therefore take at most 20 steps.
3. Keeping the list sorted has a price of its own.`,
  marks: [
    {
      quote: 'has a price of its own',
      kind: 'gray-area',
      question: 'When does sorting first cost more than it saves?',
      side: 'below',
      size: 'medium'
    },
    {
      quote: 'halves what is left',
      kind: 'conflict',
      question: 'Where does halving like this show up outside computing?',
      side: 'right',
      size: 'medium'
    }
  ]
}

/** Asked by the bread answer itself, in a card of its own. */
const BREAD_QUESTION = 'Why do some breads rise without any yeast?'

const BREAD: DemoText = {
  title: 'What makes bread dough rise',
  body: `Yeast eats the sugars in flour and gives off carbon dioxide. On its own the gas would escape. It stays because wet flour, once kneaded, forms **gluten**, a stretchy net that holds the bubbles.

\`\`\`flow
Mix: water wakes the yeast and wets the flour
Knead: the gluten net forms
Rest: gas fills the net and the dough rises
Bake: the bubbles swell, then the crumb sets
\`\`\`

- **Warmth** speeds the yeast up, and too much heat kills it.
- **Time** adds flavour, which is why some doughs rest overnight in the cold.
- **Salt** slows the yeast and tightens the net.`,
  marks: [
    {
      quote: 'Time adds flavour',
      kind: 'gray-area',
      question: 'What forms in the dough overnight that gives it flavour?',
      side: 'right',
      size: 'medium'
    },
    {
      quote: 'Yeast eats the sugars',
      kind: 'conflict',
      question: 'How did people make bread rise before they knew what yeast was?',
      side: 'left',
      size: 'medium'
    }
  ],
  card: {
    tool: 'canvas_add_explore',
    input: {
      question: BREAD_QUESTION,
      role: 'deeper',
      length: 'brief',
      relation: 'another way to rise'
    }
  }
}

/** The answer to the question of `BREAD`'s own card. */
const SODA: DemoText = {
  title: 'Bread that rises without yeast',
  body: `Baking soda does the yeast's work in minutes. Mixed with something sour, such as buttermilk, it gives off carbon dioxide **at once**, so the dough goes straight into the oven before the gas is gone. That is soda bread.

Baking powder carries its own dry acid and only needs to get wet. Puff pastry uses neither: the water between its layers turns to steam and pushes them apart.`,
  marks: [
    {
      quote: 'carries its own dry acid',
      kind: 'gray-area',
      question: 'Why does it not react in the tin?',
      side: 'right',
      size: 'small'
    }
  ]
}

/** The answers in turn: the first question of a conversation gets the first, and so on around. */
export const DEMO_ANSWERS: readonly DemoText[] = [TIDES, SEARCH, BREAD]

export const DEMO_EXPANSION: DemoText = {
  title: 'What an expansion is for',
  body: `A real model would explain the words you picked here, knowing the conversation around them. An expansion can be **expanded again**, one layer deeper, and closing it brings you back to the line you left.`,
  marks: [
    {
      quote: 'one layer deeper',
      kind: 'gray-area',
      question: 'What happens to the layers underneath?',
      side: 'right',
      size: 'small'
    }
  ]
}

/** Every text there is, for finding the one an answer holds. */
export const DEMO_TEXTS: readonly DemoText[] = [...DEMO_ANSWERS, SODA, DEMO_EXPANSION]

export const DEMO_REWRITE = 'the demo model rewrote these words'

export function demoContent({ body }: DemoText): string {
  return `${DEMO_LINE}\n\n${body}`
}

/** Whether a card holds a text of the demo model, a visual it added included. */
export function isDemoAnswer(content: string): boolean {
  return (
    content.includes(DEMO_LINE) ||
    DEMO_ANSWERS.some(({ card }) => card?.input.content?.trim() === content.trim())
  )
}

/* ---- Which reply a request gets ---- */

interface WireMessage {
  role?: string
  content?: unknown
}

interface DemoRequest {
  messages: WireMessage[]
  /** Names of the tools the request offers. */
  tools: string[]
}

type DemoReply = { text: string } | { tool: string; input: Record<string, string> }

function readRequest(body: unknown): DemoRequest {
  const { messages, tools } = JSON.parse(typeof body === 'string' ? body : '{}') as {
    messages?: WireMessage[]
    tools?: Array<{ function?: { name?: string } }>
  }
  return {
    messages: messages ?? [],
    tools: (tools ?? []).flatMap((tool) => tool.function?.name ?? [])
  }
}

const contentOf = (message: WireMessage | undefined): string =>
  typeof message?.content === 'string' ? message.content : ''

/** The demo text that `content` holds; a passage of it may have been rewritten since. */
function textIn(content: string): DemoText | undefined {
  return DEMO_TEXTS.find(({ body }) => content.includes(body.slice(0, body.indexOf(' ', 30))))
}

export function demoReply(kind: RequestKind, { messages, tools }: DemoRequest): DemoReply {
  switch (kind) {
    case 'answer': {
      const earlier = messages.filter(
        ({ role, content }) =>
          role === 'assistant' && typeof content === 'string' && content.includes(DEMO_LINE)
      )
      const asked = contentOf(messages.findLast(({ role }) => role === 'user'))
      const answer = asked.includes(BREAD_QUESTION)
        ? SODA
        : DEMO_ANSWERS[earlier.length % DEMO_ANSWERS.length]
      const added = messages.at(-1)?.role === 'tool'
      return answer.card && !added && tools.includes(answer.card.tool)
        ? answer.card
        : { text: demoContent(answer) }
    }
    case 'expand':
      return { text: demoContent(DEMO_EXPANSION) }
    case 'guidance': {
      const answered = textIn(contentOf(messages.findLast(({ role }) => role === 'assistant')))
      return {
        text: JSON.stringify({
          title: answered?.title ?? 'Demo answer',
          marks: answered?.marks ?? []
        })
      }
    }
    case 'title':
      return { text: textIn(contentOf(messages.at(-1)))?.title ?? 'Demo answer' }
    case 'transform':
      return { text: DEMO_REWRITE }
    // Nothing: a conversation keeps the title cut from its question, and no note is ever written.
    default:
      return { text: '' }
  }
}

/* ---- The reply on the wire ---- */

/** Long enough to see the waiting state, and a pace at which text can be watched and stopped. */
const FIRST_WORD_MS = 700
const WORDS_MS = 35

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer)
      reject(signal?.reason as Error)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    if (signal?.aborted) stop()
    else signal?.addEventListener('abort', stop, { once: true })
  })
}

function frame(delta: Record<string, unknown>, finish: string | null = null): string {
  return `data: ${JSON.stringify({
    id: DEMO_MODEL,
    model: DEMO_MODEL,
    choices: [{ index: 0, delta, finish_reason: finish }]
  })}\n\n`
}

/** `fetch` for one request of `kind`, streaming its reply. `pace` 0 writes it at once (tests). */
export function demoFetch(kind: RequestKind, pace = 1): typeof fetch {
  return async (_input, init) => {
    const reply = demoReply(kind, readRequest(init?.body))
    const signal = init?.signal
    async function* frames(): AsyncGenerator<string> {
      await wait(FIRST_WORD_MS * pace, signal)
      if ('tool' in reply) {
        const call = { name: reply.tool, arguments: JSON.stringify(reply.input) }
        yield frame({
          role: 'assistant',
          tool_calls: [{ index: 0, id: `demo_${reply.tool}`, type: 'function', function: call }]
        })
        yield frame({}, 'tool_calls')
      } else {
        // What it is comes whole: an answer stopped early still says so.
        const opening = reply.text.startsWith(DEMO_LINE) ? DEMO_LINE : ''
        const rest = reply.text.slice(opening.length).match(/(?:\s*\S+){1,3}\s*/g) ?? []
        for (const words of opening ? [opening, ...rest] : rest) {
          yield frame({ content: words })
          await wait(WORDS_MS * pace, signal)
        }
        yield frame({}, 'stop')
      }
      yield 'data: [DONE]\n\n'
    }
    const source = frames()
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await source.next()
        if (next.done) controller.close()
        else controller.enqueue(encoder.encode(next.value))
      },
      async cancel() {
        await source.return(undefined)
      }
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  }
}
