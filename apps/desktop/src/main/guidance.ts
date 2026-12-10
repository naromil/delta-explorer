import type { ProviderMessage } from '@delta/core/messages'
import type { RoleId } from '../shared/models'
import type { GuidanceResult } from '@delta/core/guidance'
import { parseGuidanceReply, parseSummaryReply } from '@delta/core/guidance'
import {
  buildGuidanceInstruction,
  buildSummaryInstruction,
  guidanceMarkLimit
} from '@delta/core/prompts'
import { resolveProposalBeliefs } from '@delta/core/beliefs'
import { beliefsForGuidance } from './beliefs'
import { loadAppSettings } from './config'
import { applyContextBudget } from './context-budget'
import { fitImagesToSupport, modelImageSupport } from './image-support'
import { memoriesDir, readAutoLoadedMemories } from './memory/store'
import { callProviderStream } from './provider'
import { parseProviderMessages } from './streaming'

/** The assistant's model: marks belong to the answer it wrote. */
const GUIDANCE_ROLE: RoleId = 'chat'
const GUIDANCE_TIMEOUT_MS = 60_000

function autoLoadedNotes(): ReturnType<typeof readAutoLoadedMemories> {
  try {
    return readAutoLoadedMemories(memoriesDir())
  } catch (err) {
    console.warn('Memories are unavailable for guidance:', err)
    return []
  }
}

const NONE: GuidanceResult = { proposals: [] }

/**
 * The guidance pass after an answer: `raw` is the conversation ending with that answer, as a
 * follow-up would send it. The assistant's model, without tools, names a few passages worth
 * exploring and sums the answer up (T80); the user's auto-loaded notes let it skip what they
 * know. Never throws: guidance is optional, so a failure, a timeout or the setting being off is
 * simply no marks and no summary.
 */
export async function generateGuidance(raw: unknown): Promise<GuidanceResult> {
  const settings = loadAppSettings()
  if (!settings.guidanceMarks) return NONE
  const messages = parseProviderMessages(raw)
  if (!messages || messages.at(-1)?.role !== 'assistant') return NONE
  const fitted = fitImagesToSupport(messages, modelImageSupport(GUIDANCE_ROLE))
  if (!fitted) return NONE
  const limit = guidanceMarkLimit(messages.at(-1)?.content ?? '')
  // Belief notes (#129): what this user said on the answer's subjects, so a Delta mark can
  // push against it. Switched off, or with none on these subjects, the request is as before.
  const beliefs = settings.beliefNotes
    ? await beliefsForGuidance(fitted)
    : { text: '', offered: [] }
  const request: ProviderMessage[] = [
    ...fitted,
    { role: 'user', content: buildGuidanceInstruction(limit, autoLoadedNotes(), beliefs.text) }
  ]
  try {
    let reply = ''
    const signal = AbortSignal.timeout(GUIDANCE_TIMEOUT_MS)
    for await (const chunk of callProviderStream(
      applyContextBudget(request, GUIDANCE_ROLE),
      GUIDANCE_ROLE,
      signal
    )) {
      reply += chunk
    }
    const { summary, proposals } = parseGuidanceReply(reply)
    return {
      ...(summary ? { summary } : {}),
      proposals: resolveProposalBeliefs(proposals, beliefs.offered).slice(0, limit * 2)
    }
  } catch (err) {
    console.warn('Could not mark guidance:', err)
    return NONE
  }
}

/** The longest answer sent whole to the summary-only call; a longer one is cut there. */
const SUMMARY_ANSWER_CHARS = 24_000

/**
 * A summary on its own (#156, #157), for an answer the guidance pass did not sum up: marks are
 * switched off, or the card was answered before summaries. Only the answer goes to the
 * assistant's model, so the call is short. Never throws: '' on any failure.
 */
export async function generateSummary(answer: unknown): Promise<string> {
  if (typeof answer !== 'string' || answer.trim() === '') return ''
  const request: ProviderMessage[] = [
    { role: 'user', content: buildSummaryInstruction(answer.slice(0, SUMMARY_ANSWER_CHARS)) }
  ]
  try {
    let reply = ''
    const signal = AbortSignal.timeout(GUIDANCE_TIMEOUT_MS)
    for await (const chunk of callProviderStream(
      applyContextBudget(request, GUIDANCE_ROLE),
      GUIDANCE_ROLE,
      signal
    )) {
      reply += chunk
    }
    return parseSummaryReply(reply)
  } catch (err) {
    console.warn('Could not sum up the answer:', err)
    return ''
  }
}
