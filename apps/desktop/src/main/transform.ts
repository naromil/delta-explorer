import type { ProviderMessage } from '@delta/core/messages'
import { buildTransformInstruction } from '@delta/core/prompts'
import { parseTransformReply, partialTransformText } from '@delta/core/transform'
import type { TransformReply } from '@delta/core/transform'
import type { RoleId } from '../shared/models'
import { applyContextBudget } from './context-budget'
import { autoLoadedNotes } from './guidance'
import { fitImagesToSupport, modelImageSupport } from './image-support'
import { callProviderStream } from './provider'
import { createChunkBatcher, parseProviderMessages } from './streaming'

/** The assistant's model: the passage belongs to the answer it wrote. */
const TRANSFORM_ROLE: RoleId = 'chat'
const TRANSFORM_TIMEOUT_MS = 120_000
const PASSAGE_LIMIT = 60_000
const INSTRUCTION_LIMIT = 2000
const CONTEXT_LIMIT = 1000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * Transform (T90): rewrites a passage of the answer that ends `messages`, by the user's
 * instruction (blank simplifies). The assistant's model, without tools, with the auto-loaded
 * notes so the wording fits this user. `onText` hears the whole rewrite so far as it is written
 * (T98). Never throws: a failure is `{ ok: false, error }`.
 */
export async function generateTransform(
  raw: unknown,
  onText: (text: string) => void = () => {}
): Promise<TransformReply> {
  if (!isRecord(raw)) return { ok: false, error: 'Invalid request.' }
  const { passage, instruction } = raw
  const around = {
    before: typeof raw.before === 'string' ? raw.before.slice(-CONTEXT_LIMIT) : '',
    after: typeof raw.after === 'string' ? raw.after.slice(0, CONTEXT_LIMIT) : ''
  }
  const messages = parseProviderMessages(raw.messages)
  if (
    !messages ||
    messages.at(-1)?.role !== 'assistant' ||
    typeof passage !== 'string' ||
    passage.trim() === '' ||
    passage.length > PASSAGE_LIMIT ||
    typeof instruction !== 'string' ||
    instruction.length > INSTRUCTION_LIMIT
  ) {
    return { ok: false, error: 'Invalid request.' }
  }
  const fitted = fitImagesToSupport(messages, modelImageSupport(TRANSFORM_ROLE))
  if (!fitted) return { ok: false, error: 'Invalid request.' }
  const request: ProviderMessage[] = [
    ...fitted,
    {
      role: 'user',
      content: buildTransformInstruction(passage, instruction, autoLoadedNotes(), around)
    }
  ]
  let shown = ''
  const batcher = createChunkBatcher((delta) => {
    shown += delta
    const text = partialTransformText(shown, passage)
    if (text !== null) onText(text)
  })
  try {
    let reply = ''
    const signal = AbortSignal.timeout(TRANSFORM_TIMEOUT_MS)
    for await (const chunk of callProviderStream(
      applyContextBudget(request, TRANSFORM_ROLE),
      TRANSFORM_ROLE,
      signal,
      undefined,
      'transform'
    )) {
      reply += chunk
      batcher.push(chunk)
    }
    const text = parseTransformReply(reply, passage)
    return text === null ? { ok: false, error: 'The model sent back nothing.' } : { ok: true, text }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    batcher.stop()
  }
}
