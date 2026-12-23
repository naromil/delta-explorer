import { describe, expect, it } from 'vitest'
import type { CanvasCard } from '@delta/core/canvas'
import type { CanvasRecord, ConversationRecord, Turn } from '@delta/core/conversation'
import { migrateConversationRecord } from '@delta/core/conversation'
import type { LegacyTurn } from '@delta/core/rich-text'
import { buildConversationMaterial, buildSingleMaterial } from '../../src/main/kb/analysis'

function legacyRecord(turns: LegacyTurn[]): ConversationRecord {
  return {
    id: 'kb1',
    title: 'KB',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    source: 'chat',
    state: { turns },
    kbFed: false
  } as unknown as ConversationRecord
}

function turn(id: number, role: Turn['role'], content: string): Turn {
  return { id, role, content, expansions: [] }
}

function chatRecord(turns: Turn[]): ConversationRecord {
  return {
    id: 'kb2',
    title: 'KB',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    source: 'chat',
    state: { turns },
    kbFed: false
  }
}

function canvasRecord(turns: Turn[], cards: CanvasCard[]): CanvasRecord {
  const record = chatRecord(turns)
  return {
    ...record,
    source: 'canvas',
    state: { turns },
    canvas: { cards, viewport: { x: 0, y: 0, zoom: 1 } } as CanvasRecord['canvas']
  }
}

/** Exchange `n` uses turn ids `2n` and `2n + 1`. */
function exchangeTurns(...numbers: number[]): Turn[] {
  return numbers.flatMap((n) => [
    turn(2 * n, 'user', `question ${n}`),
    turn(2 * n + 1, 'assistant', `answer ${n}`)
  ])
}

function messageCard(id: string, n: number, parentId?: string): CanvasCard {
  return {
    kind: 'message',
    id,
    rect: { x: 0, y: 0, w: 100, h: 100 },
    userTurnId: 2 * n,
    turnId: 2 * n + 1,
    ...(parentId !== undefined ? { parentId } : {})
  }
}

describe('buildSingleMaterial', () => {
  it('reads migrated expansion fields, including nested answers', () => {
    const record = migrateConversationRecord(
      legacyRecord([
        {
          id: 1,
          role: 'assistant',
          content: 'ignored',
          segments: [
            { kind: 'text', text: 'Alpha ' },
            {
              kind: 'expansion',
              expansionId: 1,
              originalText: 'beta',
              cachedText: 'discarded when children exist',
              prompt: 'more',
              folded: false,
              segments: [
                { kind: 'text', text: 'beta ' },
                {
                  kind: 'expansion',
                  expansionId: 2,
                  originalText: 'one',
                  cachedText: 'child answer',
                  folded: false,
                  segments: []
                }
              ]
            }
          ]
        }
      ])
    )

    const material = buildSingleMaterial(record)

    expect(material).toContain('Expanded terms:')
    expect(material).toContain('- Context: Alpha beta')
    expect(material).toContain('  Term: "beta"')
    expect(material).toContain('  Answer: beta one')
    expect(material).toContain('  User asked: "more"')
    expect(material).toContain('  Term: "one"')
    expect(material).toContain('  Answer: child answer')
  })

  it('lists passages the user transformed with their instruction (T90)', () => {
    const answer: Turn = {
      ...turn(2, 'assistant', 'Short now.'),
      transforms: [
        { passage: 'A long winded passage', instruction: '' },
        { passage: 'Another one', instruction: 'as a list' }
      ]
    }
    const material = buildSingleMaterial(chatRecord([turn(1, 'user', 'Explain'), answer]))
    expect(material).toContain('Passages the user had rewritten with Transform')
    expect(material).toContain('- "A long winded passage" → simplify (the default)')
    expect(material).toContain('- "Another one" → "as a list"')
  })

  it('lists highlighted passages with the question they answer, nested answers included', () => {
    const answer: Turn = {
      ...turn(2, 'assistant', 'ATP is made in the **mitochondria** by respiration.'),
      highlights: [{ start: 12, end: 35 }],
      expansions: [
        {
          id: 1,
          start: 19,
          end: 35,
          originalText: '**mitochondria**',
          answer: 'Organelles with their own DNA.',
          prompt: 'Why?',
          status: 'done',
          folded: true,
          children: [],
          highlights: [{ start: 15, end: 29 }]
        }
      ]
    }
    const material = buildSingleMaterial(
      chatRecord([turn(1, 'user', 'Where is ATP made?'), answer])
    )

    expect(material).toContain('Highlighted by the user')
    expect(material).toContain('- "in the mitochondria"\n  In the answer to: Where is ATP made?')
    expect(material).toContain('- "their own DNA"\n  In the answer to: Why?')
  })

  it('lists the guidance marks the user expanded or silenced, not the open ones', () => {
    const content = 'Enzymes fit like a lock and its key, and lose their shape above 40 °C.'
    const at = (text: string): { start: number; end: number } => ({
      start: content.indexOf(text),
      end: content.indexOf(text) + text.length
    })
    const answer: Turn = {
      ...turn(2, 'assistant', content),
      marks: [
        { ...at('a lock and its key'), kind: 'conflict', question: 'Rigid?', status: 'expanded' },
        { ...at('lose their shape'), kind: 'gray-area', question: 'Why?', status: 'silenced' },
        { ...at('above 40 °C'), kind: 'gray-area', question: 'When?', status: 'open' }
      ]
    }
    const material = buildSingleMaterial(chatRecord([turn(1, 'user', 'Enzymes?'), answer]))
    expect(material).toContain('Guidance marks the user answered:')
    expect(material).toContain('- Expanded (conflict): "a lock and its key"')
    expect(material).toContain('- Silenced (gray area): "lose their shape"')
    expect(material).not.toContain('"above 40')
    expect(buildSingleMaterial(chatRecord(exchangeTurns(1)))).not.toContain('Guidance marks')
  })

  it('names the belief a Delta mark pushed against, for the curator (#129)', () => {
    const content = 'Enzymes fit like a lock and its key.'
    const start = content.indexOf('a lock')
    const material = buildSingleMaterial(
      chatRecord([
        {
          id: 1,
          role: 'assistant',
          content,
          expansions: [],
          marks: [
            {
              start,
              end: start + 6,
              kind: 'conflict',
              question: 'Rigid?',
              status: 'silenced',
              belief: {
                ref: 'beliefs/biology.md#enzymes-are-rigid',
                quote: 'an enzyme is a rigid lock',
                date: '2026-11-28',
                kind: 'said'
              }
            }
          ]
        }
      ])
    )
    expect(material).toContain(
      '- Silenced (conflict, pushing against belief beliefs/biology.md#enzymes-are-rigid): "a lock"'
    )

    expect(material).not.toContain('Conversation id')
    expect(buildSingleMaterial(chatRecord([]), { beliefs: true })).toContain('Conversation id: kb2')
  })

  it('omits the highlight section when nothing is highlighted', () => {
    expect(buildSingleMaterial(chatRecord(exchangeTurns(1)))).not.toContain('Highlighted')
  })

  it('omits the expansion section when no turn has expansions', () => {
    const record = migrateConversationRecord(
      legacyRecord([
        { id: 1, role: 'user', content: 'what is X' },
        { id: 2, role: 'assistant', content: 'X is Y' }
      ])
    )

    const material = buildSingleMaterial(record)

    expect(material).toContain('Questions:')
    expect(material).toContain('- User: what is X\n  Assistant: X is Y')
    expect(material).not.toContain('Thread 1')
    expect(material).not.toContain('Expanded terms:')
  })

  it('truncates a long expansion answer to 300 characters', () => {
    const long = 'x'.repeat(350)
    const record = migrateConversationRecord(
      legacyRecord([
        {
          id: 1,
          role: 'assistant',
          content: '',
          segments: [
            { kind: 'text', text: 'Term ' },
            {
              kind: 'expansion',
              expansionId: 1,
              originalText: 'term',
              cachedText: long,
              folded: false,
              segments: []
            }
          ]
        }
      ])
    )

    const material = buildSingleMaterial(record)
    expect(material).toContain('  Answer: ' + 'x'.repeat(300) + '...')
    expect(material).not.toContain('x'.repeat(301))
  })

  it('includes the newest answer and skips failed ones', () => {
    const material = buildSingleMaterial(
      chatRecord([
        turn(1, 'user', 'first'),
        { ...turn(2, 'assistant', 'Request failed: 500'), error: true },
        turn(3, 'user', 'second'),
        turn(4, 'assistant', 'the newest answer')
      ])
    )

    expect(material).not.toContain('Request failed')
    expect(material).toContain('- User: second\n  Assistant: the newest answer')
  })

  it('pairs each canvas question with its own answer, not the last one created', () => {
    const material = buildSingleMaterial(
      canvasRecord(exchangeTurns(1, 2), [messageCard('a', 1), messageCard('b', 2)])
    )

    expect(material).toContain(
      [
        'Thread 1:',
        '- User: question 1',
        '  Assistant: answer 1',
        'Thread 2:',
        '- User: question 2',
        '  Assistant: answer 2'
      ].join('\n')
    )
  })

  it('shows a fork once, with each branch continuing the shared history', () => {
    const material = buildSingleMaterial(
      canvasRecord(exchangeTurns(1, 2, 3, 4), [
        messageCard('root', 1),
        messageCard('left', 2, 'root'),
        messageCard('right', 3, 'root'),
        messageCard('after-left', 4, 'left')
      ])
    )

    expect(material).toContain(
      [
        'Thread 1:',
        '- User: question 1',
        '  Assistant: answer 1',
        'Thread 2 (continues Thread 1):',
        '- User: question 2',
        '  Assistant: answer 2',
        '- User: question 4',
        '  Assistant: answer 4',
        'Thread 3 (continues Thread 1):',
        '- User: question 3',
        '  Assistant: answer 3'
      ].join('\n')
    )
    expect(material.match(/question 1/g)).toHaveLength(1)
  })

  it('keeps a canvas with a single line of cards free of thread labels', () => {
    const material = buildSingleMaterial(
      canvasRecord(exchangeTurns(1, 2), [messageCard('a', 1), messageCard('b', 2, 'a')])
    )

    expect(material).not.toContain('Thread')
    expect(material).toContain('- User: question 2\n  Assistant: answer 2')
  })

  it('loses nothing when the stored canvas links or layout cannot be trusted', () => {
    const cyclic = buildSingleMaterial(
      canvasRecord(exchangeTurns(1, 2), [messageCard('a', 1, 'b'), messageCard('b', 2, 'a')])
    )
    expect(cyclic).toContain('question 1')
    expect(cyclic).toContain('question 2')

    const unplaced = buildSingleMaterial(canvasRecord(exchangeTurns(1, 2), []))
    expect(unplaced).toContain('question 1')
    expect(unplaced).toContain('answer 2')
  })
})

describe('questions the assistant wrote', () => {
  const offered = 'How do enzymes lose their shape?'
  const answer: Turn = {
    ...turn(3, 'assistant', 'Heat makes enzymes lose their shape.'),
    marks: [
      { start: 5, end: 10, kind: 'gray-area', question: offered, status: 'expanded' },
      { start: 11, end: 18, kind: 'conflict', question: 'Who found them?', status: 'silenced' }
    ],
    expansions: [
      {
        id: 1,
        start: 5,
        end: 10,
        originalText: 'makes',
        answer: 'Bonds break.',
        prompt: offered,
        status: 'done',
        folded: false,
        children: []
      },
      {
        id: 2,
        start: 25,
        end: 30,
        originalText: 'their',
        answer: 'The enzymes.',
        prompt: 'whose?',
        status: 'done',
        folded: false,
        children: []
      }
    ]
  }
  const added = messageCard('b', 2, 'a')
  const record = canvasRecord(
    [turn(2, 'user', 'enzymes?'), answer, ...exchangeTurns(2)],
    [messageCard('a', 1), { ...added, spawned: true } as CanvasCard]
  )

  it('are never given as the words of the user', () => {
    const text = buildSingleMaterial(record)
    expect(text).toContain('- User: enzymes?')
    expect(text).toContain('User asked: "whose?"')
    expect(text).toContain(`Offered by the assistant, and followed: "${offered}"`)
    expect(text).not.toContain(`User asked: "${offered}"`)
    expect(text).toContain('- Card the assistant added: question 2')
    expect(text).not.toContain('User: question 2')
  })

  it('say what a silenced mark had offered', () => {
    expect(buildSingleMaterial(record)).toContain(
      '- Silenced (conflict): "enzymes", offering "Who found them?"'
    )
  })

  it('count as unread for a dream that took them for the user’s, and nothing else does', () => {
    const { keys, offered: byModel } = buildConversationMaterial(record)
    expect(byModel).toHaveLength(2)
    const before = new Set(keys.filter((key) => !byModel.includes(key)))
    const again = buildConversationMaterial(record, { reviewed: before })
    expect(again.fresh).toBe(true)
    expect(again.text).toContain('Card the assistant added: question 2')
    expect(again.text).toContain(offered)
    expect(again.text).not.toContain('whose?')
    expect(again.text).not.toContain('Silenced')
    expect(buildConversationMaterial(record, { reviewed: new Set(keys) }).fresh).toBe(false)
  })
})
