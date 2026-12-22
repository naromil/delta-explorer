import { createHash } from 'crypto'
import type { ConversationRecord } from '@delta/core/conversation'
import {
  buildConversationMaterial as buildMaterial,
  buildKbMemoryRequest,
  type ConversationMaterial,
  type MaterialOptions
} from '@delta/core/dream-material'
import type { MemoryCorrection } from '@delta/core/memory-notes'
import { buildKbMemorySystemPrompt } from '@delta/core/prompts'
import type { ProviderMessage } from '../provider'

export { MATERIAL_SEPARATOR, type ConversationMaterial } from '@delta/core/dream-material'

/** The stored keys are cut from this digest, so it must not change (`kb/reviewed.json`). */
function hash(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 16)
}

export function buildConversationMaterial(
  record: ConversationRecord,
  options: Omit<MaterialOptions, 'hash'> = {}
): ConversationMaterial {
  return buildMaterial(record, { ...options, hash })
}

/** All of one conversation, as a manual re-analysis reads it. */
export function buildSingleMaterial(
  record: ConversationRecord,
  options: { beliefs?: boolean } = {}
): string {
  return buildConversationMaterial(record, options).text
}

export function buildKbMemoryMessages(
  materialsText: string,
  beliefs = false,
  corrections: readonly MemoryCorrection[] = []
): ProviderMessage[] {
  return [
    { role: 'system', content: buildKbMemorySystemPrompt(beliefs) },
    { role: 'user', content: buildKbMemoryRequest(materialsText, corrections) }
  ]
}
