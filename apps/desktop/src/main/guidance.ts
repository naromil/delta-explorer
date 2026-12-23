import type { ProviderMessage } from '@delta/core/messages'
import type { RoleId } from '../shared/models'
import type { GuidanceResult } from '@delta/core/guidance'
import { parseGuidanceReply, parseTitleReply, readingExcerpt } from '@delta/core/guidance'
import {
  buildGuidanceInstruction,
  buildTitleInstruction,
  GUIDANCE_READING_CHARS,
  guidanceMarkLimit
} from '@delta/core/prompts'
import { resolveProposalBeliefs } from '@delta/core/beliefs'
import { readingOf } from './answer-reading'
import { beliefsForGuidance } from './beliefs'
import { loadAppSettings } from './config'
import { applyContextBudget } from './context-budget'
import { fitImagesToSupport, modelImageSupport } from './image-support'
import { canTakeNotes, keepNote, takeNotes } from './memory/notes'
import { memoriesDir, readAutoLoadedMemories } from './memory/store'
import { callProviderStream } from './provider'
import { parseProviderMessages } from './streaming'

/** The assistant's model: marks belong to the answer it wrote. */
const GUIDANCE_ROLE: RoleId = 'chat'
const GUIDANCE_TIMEOUT_MS = 60_000

export function autoLoadedNotes(): ReturnType<typeof readAutoLoadedMemories> {
  try {
    return readAutoLoadedMemories(memoriesDir())
  } catch (err) {
    console.warn('Memories are unavailable for guidance:', err)
    return []
  }
}

const NONE: GuidanceResult = { proposals: [] }

interface GuidancePass {
  result: GuidanceResult
  /** What the exchange showed about the user, in one line. */
  note?: string
  /** The user asked to have something remembered or forgotten: what the notes pass goes on from. */
  notes?: { request: ProviderMessage[]; reply: string }
}

async function runGuidancePass(raw: unknown): Promise<GuidancePass> {
  const settings = loadAppSettings()
  const marksOn = settings.guidanceMarks
  const notesOn = canTakeNotes()
  if (!marksOn && !notesOn) return { result: NONE }
  const messages = parseProviderMessages(raw)
  if (!messages || messages.at(-1)?.role !== 'assistant') return { result: NONE }
  const fitted = fitImagesToSupport(messages, modelImageSupport(GUIDANCE_ROLE))
  if (!fitted) return { result: NONE }
  const answer = messages.at(-1)?.content ?? ''
  const limit = guidanceMarkLimit(answer, settings.markDensity)
  // Belief notes (#129): what this user said on the answer's subjects, so a Delta mark can
  // push against it. Switched off, or with none on these subjects, the request is as before.
  const beliefs =
    marksOn && settings.beliefNotes ? await beliefsForGuidance(fitted) : { text: '', offered: [] }
  const autoLoaded = autoLoadedNotes()
  const requestWith = (reading: string): ProviderMessage[] =>
    applyContextBudget(
      [
        ...fitted,
        {
          role: 'user',
          content: buildGuidanceInstruction(
            limit,
            autoLoaded,
            beliefs.text,
            { marks: marksOn, notes: notesOn },
            reading
          )
        }
      ],
      GUIDANCE_ROLE
    )
  // What the answer read, so a mark can ask for what the source says and the answer left out.
  const reading = marksOn ? readingExcerpt(readingOf(answer), GUIDANCE_READING_CHARS) : ''
  let request = requestWith(reading)
  // Never at the cost of the conversation: a model with a small window goes without.
  if (reading && request.length <= fitted.length) request = requestWith('')
  try {
    let reply = ''
    const signal = AbortSignal.timeout(GUIDANCE_TIMEOUT_MS)
    for await (const chunk of callProviderStream(
      request,
      GUIDANCE_ROLE,
      signal,
      undefined,
      'guidance'
    )) {
      reply += chunk
    }
    const { title, proposals, note, remember } = parseGuidanceReply(reply)
    return {
      result: {
        ...(title ? { title } : {}),
        proposals: marksOn
          ? resolveProposalBeliefs(proposals, beliefs.offered).slice(0, limit * 2)
          : []
      },
      ...(notesOn && remember ? { notes: { request, reply } } : {}),
      ...(notesOn && note && !remember ? { note } : {})
    }
  } catch (err) {
    console.warn('Could not mark guidance:', err)
    return { result: NONE }
  }
}

/**
 * The pass after an answer: `raw` is the conversation ending with that answer, as a follow-up
 * would send it. The assistant's model, without tools, names a few passages worth exploring and
 * gives the answer a title (T83); the user's auto-loaded notes let it skip what they know. It
 * also keeps a note of what the exchange showed about the user (T91), in the same reply; only when
 * they asked to have something remembered, corrected or forgotten does the notes pass follow in the
 * background, after this has answered. With guidance marks off it still runs for the title and
 * the notes, unless notes cannot be taken either. Never throws: a failure, a timeout or both
 * being off is simply no marks and no title.
 *
 * `onNotes` hears what the notes pass is doing while it runs (T98), and always ends with `null`,
 * at once when no pass follows.
 */
export async function generateGuidance(
  raw: unknown,
  onNotes: (label: string | null) => void = () => {}
): Promise<GuidanceResult> {
  const { result, note, notes } = await runGuidancePass(raw)
  if (notes) void takeNotes(notes.request, notes.reply, onNotes).then(() => onNotes(null))
  else onNotes(null)
  if (note) void keepNote(note)
  return result
}

/** The longest answer sent whole to the title-only call; a longer one is cut there. */
const TITLE_ANSWER_CHARS = 24_000

/**
 * A title on its own (#156, #157), for an answer the guidance pass did not name: marks are
 * switched off, or the card was answered before titles. Only the answer goes to the
 * assistant's model, so the call is short. Never throws: '' on any failure.
 */
export async function generateAnswerTitle(answer: unknown): Promise<string> {
  if (typeof answer !== 'string' || answer.trim() === '') return ''
  const request: ProviderMessage[] = [
    { role: 'user', content: buildTitleInstruction(answer.slice(0, TITLE_ANSWER_CHARS)) }
  ]
  try {
    let reply = ''
    const signal = AbortSignal.timeout(GUIDANCE_TIMEOUT_MS)
    for await (const chunk of callProviderStream(
      applyContextBudget(request, GUIDANCE_ROLE),
      GUIDANCE_ROLE,
      signal,
      undefined,
      'title'
    )) {
      reply += chunk
    }
    return parseTitleReply(reply)
  } catch (err) {
    console.warn('Could not title the answer:', err)
    return ''
  }
}
