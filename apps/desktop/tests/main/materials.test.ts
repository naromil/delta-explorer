import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { granted } = vi.hoisted(() => ({
  granted: new Map<string, { name: string; path: string }>()
}))

vi.mock('../../src/main/config', () => ({
  loadAppSettings: () => ({}),
  resolveRole: () => ({ connection: { providerType: 'openai', apiKey: 'k' }, model: 'm' }),
  RoleUnassignedError: class RoleUnassignedError extends Error {}
}))
// Grants live in the app's config folder; the tools only ever see what `resolve` returns.
vi.mock('../../src/main/materials/grants', () => ({
  materialsGrants: () => ({
    resolve: (ids: string[]) => ids.flatMap((id) => (granted.has(id) ? [granted.get(id)] : []))
  })
}))
// The real renderer is a hidden Electron window; the tools take a stand-in.
vi.mock('../../src/main/materials/render', () => ({ renderMaterial: vi.fn() }))

import {
  copyableText,
  countMaterial,
  findMaterials,
  grepMaterials,
  listMaterials,
  MAX_READ_CHARS,
  readMaterial,
  resolveMaterialsRoot
} from '../../src/main/materials/store'
import type { MaterialsRoot } from '../../src/main/materials/store'
import { createMaterialsTools, withMaterials } from '../../src/main/materials/tools'
import type { MaterialRenderer } from '../../src/main/materials/tools'
import { callProvider, withToolImages } from '../../src/main/provider'
import type { AgentTools } from '../../src/main/provider'
import { MAX_COPIED_CHARS } from '@delta/core/materials'
import { TOOL_IMAGES_NOTE } from '@delta/core/prompts'
import type { ImageInput } from '@delta/core/messages'

let base: string
let root: string

/**
 * Every visible file and folder of the fixture dropped as its own item, so its top-level names
 * are the tools' top-level entries. Links are left out: a drop gives a real file or folder.
 */
function all(): MaterialsRoot {
  const items = readdirSync(root)
    .filter((name) => !name.startsWith('.') && !lstatSync(join(root, name)).isSymbolicLink())
    .map((name) => ({ name, path: join(root, name) }))
  const resolved = resolveMaterialsRoot(items)
  if (!resolved) throw new Error('expected materials')
  return resolved
}

function run(
  tools: ReturnType<typeof createMaterialsTools>,
  name: string,
  input: unknown
): unknown {
  const execute = tools[name].execute as (input: unknown, options: unknown) => unknown
  return execute(input, { toolCallId: 't', messages: [] })
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'delta-materials-'))
  root = join(base, 'materials')
  mkdirSync(join(root, 'calculus', 'week-1', 'deep'), { recursive: true })
  mkdirSync(join(root, '.git'))
  writeFileSync(join(root, 'README.md'), 'Course overview\nSecond line')
  writeFileSync(
    join(root, 'calculus', 'limits.md'),
    'A limit is a value.\nEpsilon-Delta definition'
  )
  writeFileSync(join(root, 'calculus', 'week-1', 'deep', 'proof.txt'), 'delta proof')
  writeFileSync(join(root, 'calculus', 'slides.pdf'), Buffer.from([37, 80, 68, 70, 0, 1, 2]))
  writeFileSync(join(root, '.git', 'config'), 'delta secret')
  writeFileSync(join(root, '.env'), 'KEY=delta')
  writeFileSync(join(base, 'outside.md'), 'delta outside')
  granted.clear()
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('listMaterials', () => {
  it('lists to a depth, with sizes, and marks what it did not open', () => {
    const listing = listMaterials(all(), '.', 2)
    expect(listing).toContain('README.md (27 B)')
    expect(listing).toContain('calculus/limits.md')
    expect(listing).toContain('calculus/week-1/ …')
    expect(listing).not.toContain('proof.txt')
    expect(listMaterials(all(), '.', 8)).toContain('calculus/week-1/deep/proof.txt')
  })

  it('hides dotfiles and truncates a long listing', () => {
    expect(listMaterials(all(), '.', 8)).not.toMatch(/\.git|\.env/)
    expect(listMaterials(all(), '.', 8, 2).split('\n')).toHaveLength(3)
  })
})

describe('readMaterial', () => {
  it('reads a text file and refuses a binary one', async () => {
    expect(await readMaterial(all(), 'calculus/limits.md')).toBe(
      'A limit is a value.\nEpsilon-Delta definition'
    )
    await expect(readMaterial(all(), 'calculus/slides.pdf')).rejects.toThrow(/materials_view/)
    writeFileSync(join(root, 'blob.bin'), Buffer.from([1, 0, 2]))
    await expect(readMaterial(all(), 'blob.bin')).rejects.toThrow(/not a text file/)
  })

  it('pages a long file by line', async () => {
    const line = 'x'.repeat(999)
    writeFileSync(join(root, 'long.txt'), Array.from({ length: 60 }, () => line).join('\n'))
    const first = await readMaterial(all(), 'long.txt')
    expect(first.length).toBeLessThan(MAX_READ_CHARS + 200)
    expect(first).toMatch(/… lines 1-24 of 60; continue with start_line 25$/)
    expect(await readMaterial(all(), 'long.txt', 49)).toMatch(/… lines 49-60 of 60$/)
    await expect(readMaterial(all(), 'long.txt', 61)).rejects.toThrow(/only 60 lines/)
    expect(await readMaterial(all(), 'long.txt', 3, 2)).toMatch(
      /… lines 3-4 of 60; continue with start_line 5$/
    )
  })

  it('never leaves the folder', async () => {
    symlinkSync(join(base, 'outside.md'), join(root, 'link.md'))
    symlinkSync(base, join(root, 'up'))
    for (const path of ['../outside.md', join(base, 'outside.md')]) {
      await expect(readMaterial(all(), path)).rejects.toThrow(/Invalid path/)
    }
    // Links beside the drops were never dropped; links inside a dropped folder are refused.
    for (const path of ['link.md', 'up/outside.md']) {
      await expect(readMaterial(all(), path)).rejects.toThrow(/No such file/)
    }
    symlinkSync(join(base, 'outside.md'), join(root, 'calculus', 'link.md'))
    await expect(readMaterial(all(), 'calculus/link.md')).rejects.toThrow(/Invalid path/)
    await expect(readMaterial(all(), '.git/config')).rejects.toThrow(/No such file/)
    await expect(readMaterial(all(), '.env')).rejects.toThrow(/No such file/)
    expect(listMaterials(all(), '.', 8)).not.toMatch(/link\.md|up\//)
  })
})

describe('grepMaterials', () => {
  it('finds literal text case-insensitively, skipping hidden and binary files', async () => {
    symlinkSync(join(base, 'outside.md'), join(root, 'link.md'))
    expect((await grepMaterials(all(), 'DELTA')).split('\n')).toEqual([
      'calculus/limits.md:2: Epsilon-Delta definition',
      'calculus/week-1/deep/proof.txt:1: delta proof'
    ])
    expect(await grepMaterials(all(), 'delta', 'calculus/limits.md')).toBe(
      'calculus/limits.md:2: Epsilon-Delta definition'
    )
    expect(await grepMaterials(all(), 'nothing here')).toBe('(no matches)')
    await expect(grepMaterials(all(), ' ')).rejects.toThrow(/must not be empty/)
  })

  it('searches a large text file named by path, and names the ones a folder search skips', async () => {
    // A whole book as text is larger than a folder search reads per file.
    const book = `${'filler line of the book\n'.repeat(120_000)}the Bolzano theorem\n`
    writeFileSync(join(root, 'calculus', 'book.txt'), book)
    expect(await grepMaterials(all(), 'bolzano', 'calculus/book.txt')).toBe(
      'calculus/book.txt:120001: the Bolzano theorem'
    )
    expect(await grepMaterials(all(), 'bolzano')).toBe(
      '(no matches)\n… skipped calculus/book.txt (2.7 MB): too large for a folder search; search it by its path'
    )
    expect(await grepMaterials(all(), 'delta', 'calculus')).toContain(
      '… skipped calculus/book.txt (2.7 MB)'
    )
  })
})

describe('findMaterials and countMaterial', () => {
  it('matches names by glob, and paths when the glob has a slash', () => {
    expect(findMaterials(all(), '*.PDF')).toBe('calculus/slides.pdf (7 B)')
    expect(findMaterials(all(), 'week-?')).toBe('calculus/week-1/')
    expect(findMaterials(all(), 'calculus/**/*.txt')).toBe('calculus/week-1/deep/proof.txt (11 B)')
    expect(findMaterials(all(), 'calculus/*.txt')).toBe('(no matches)')
    expect(findMaterials(all(), '*config*')).toBe('(no matches)')
    expect(findMaterials(all(), '(a+)+$')).toBe('(no matches)')
    expect(() => findMaterials(all(), '*', '../')).toThrow(/Invalid path/)
  })

  it('counts a text file', async () => {
    expect(await countMaterial(all(), 'README.md')).toBe(
      'README.md: 2 lines, 4 words, 27 characters'
    )
  })
})

describe('resolveMaterialsRoot', () => {
  it('keeps the items still there, each under a name of its own', () => {
    expect(resolveMaterialsRoot([])).toBeNull()
    expect(resolveMaterialsRoot([{ name: 'gone', path: join(base, 'missing') }])).toBeNull()
    mkdirSync(join(base, 'other', 'calculus'), { recursive: true })
    const resolved = resolveMaterialsRoot([
      { name: 'calculus', path: join(root, 'calculus') },
      { name: 'gone', path: join(base, 'missing') },
      { name: 'Calculus', path: join(base, 'other', 'calculus') },
      { name: '..', path: join(base, 'outside.md') }
    ])
    expect(resolved?.map((item) => [item.name, item.isDirectory])).toEqual([
      ['calculus', true],
      ['Calculus (2)', true],
      ['outside.md', false]
    ])
  })
})

describe('several dropped items (T77)', () => {
  let dropped: MaterialsRoot

  beforeEach(() => {
    const resolved = resolveMaterialsRoot([
      { name: 'README.md', path: join(root, 'README.md') },
      { name: 'week-1', path: join(root, 'calculus', 'week-1') },
      { name: '.env', path: join(root, '.env') }
    ])
    if (!resolved) throw new Error('expected materials')
    dropped = resolved
  })

  it('are the top-level entries, and nothing beside them can be read', async () => {
    expect(listMaterials(dropped, '.', 8).split('\n')).toEqual([
      'README.md (27 B)',
      'week-1/',
      'week-1/deep/',
      'week-1/deep/proof.txt (11 B)',
      '.env (9 B)'
    ])
    expect(listMaterials(dropped, '.', 1)).toContain('week-1/ …')
    expect(await readMaterial(dropped, 'week-1/deep/proof.txt')).toBe('delta proof')
    expect(await readMaterial(dropped, './README.md')).toBe('Course overview\nSecond line')
    // A dropped file may have a hidden name: the user chose it.
    expect(await readMaterial(dropped, '.env')).toBe('KEY=delta')
    expect(findMaterials(dropped, '*.txt')).toBe('week-1/deep/proof.txt (11 B)')
    expect((await grepMaterials(dropped, 'delta')).split('\n')).toEqual([
      'week-1/deep/proof.txt:1: delta proof',
      '.env:1: KEY=delta'
    ])
    // Their neighbours and parents stay out of sight.
    await expect(readMaterial(dropped, 'calculus/limits.md')).rejects.toThrow(/No such file/)
    await expect(readMaterial(dropped, 'README.md/x')).rejects.toThrow(/No such file/)
    await expect(readMaterial(dropped, 'week-1/../limits.md')).rejects.toThrow(/not allowed/)
    await expect(readMaterial(dropped, '.')).rejects.toThrow(/Not a file/)
    expect(() => listMaterials(dropped, 'calculus')).toThrow(/No such file/)
  })
})

describe('withMaterials', () => {
  const agent: AgentTools = { tools: {}, instructions: 'memory rules', maxSteps: 10 }

  beforeEach(() => {
    granted.set('c', { name: 'calculus', path: join(root, 'calculus') })
    granted.set('r', { name: 'README.md', path: join(root, 'README.md') })
  })

  it('adds read-only tools, the layout of what the request names and room to explore', () => {
    const extended = withMaterials(agent, 'yes', ['c', 'r'])
    expect(Object.keys(extended?.tools ?? {})).toEqual([
      'materials_ls',
      'materials_find',
      'materials_cat',
      'materials_wc',
      'materials_grep',
      'materials_view'
    ])
    expect(extended?.instructions).toMatch(/^memory rules\n\n/)
    expect(extended?.instructions).toContain('calculus/limits.md')
    expect(extended?.instructions).toContain('README.md (27 B)')
    expect(extended?.maxSteps).toBe(16)
    // Only what this conversation's request names.
    expect(withMaterials(agent, 'yes', ['r'])?.instructions).not.toContain('calculus')
  })

  it('leaves the agent alone with nothing dropped, nothing granted or no tools', () => {
    expect(withMaterials(undefined, 'yes', ['c'])).toBeUndefined()
    expect(withMaterials(agent, 'yes', [])).toBe(agent)
    expect(withMaterials(agent, 'yes', ['made-up'])).toBe(agent)
    granted.set('gone', { name: 'gone', path: join(base, 'missing') })
    expect(withMaterials(agent, 'yes', ['gone'])).toBe(agent)
  })

  it('reports a refusal to the model as a tool result and changes nothing on disk', async () => {
    const tools = createMaterialsTools(all(), { images: true, toolImages: new Map() })
    const before = readdirSync(root, { recursive: true })
    expect(
      await run(tools, 'materials_cat', { path: '../outside.md', start_line: 1, line_count: 9 })
    ).toMatch(/^Error: Invalid/)
    expect(await run(tools, 'materials_grep', { text: 'limit', path: '.' })).toContain(
      'limits.md:1'
    )
    expect(await run(tools, 'materials_ls', { path: 'calculus', depth: 2 })).toContain(
      'calculus/week-1/'
    )
    expect(readdirSync(root, { recursive: true })).toEqual(before)
  })
})

describe('materials_view', () => {
  const render: MaterialRenderer = async (file, firstPage, lastPage, images) => ({
    pageCount: file.kind === 'pdf' ? 9 : 1,
    pages: Array.from({ length: Math.min(lastPage, 9) - firstPage + 1 }, (_, index) => ({
      page: firstPage + index,
      text: file.kind === 'pdf' ? `text of page ${firstPage + index}` : '',
      ...(images && { image: `IMG${firstPage + index}` })
    }))
  })
  const view = (
    tools: ReturnType<typeof createMaterialsTools>,
    id: string,
    input: { path: string; first_page: number; last_page: number }
  ): Promise<string> =>
    (tools.materials_view.execute as (input: unknown, options: unknown) => Promise<string>)(input, {
      toolCallId: id,
      messages: []
    })

  beforeEach(() => {
    writeFileSync(join(root, 'diagram.PNG'), Buffer.from([137, 80, 78, 71, 0]))
  })

  it('returns page text and hands the pictures to the request, four pages at a time', async () => {
    const toolImages = new Map<string, ImageInput[]>()
    const tools = createMaterialsTools(all(), { images: true, toolImages, render })
    const result = await view(tools, 'a', {
      path: 'calculus/slides.pdf',
      first_page: 2,
      last_page: 9
    })
    expect(result).toMatch(/^calculus\/slides\.pdf: pages 2-5 of 9\. The pictures are attached/)
    expect(result).toContain('--- Page 5 text ---\ntext of page 5')
    expect(result).not.toContain('IMG')
    expect(toolImages.get('a')).toEqual(
      [2, 3, 4, 5].map((page) => ({ mediaType: 'image/jpeg', data: `IMG${page}` }))
    )
    expect(await view(tools, 'b', { path: 'diagram.PNG', first_page: 1, last_page: 1 })).toMatch(
      /^diagram\.PNG: The pictures are attached/
    )
    expect(toolImages.get('b')).toHaveLength(1)
  })

  it('stops attaching pictures once the request holds twelve', async () => {
    const toolImages = new Map<string, ImageInput[]>()
    const tools = createMaterialsTools(all(), { images: true, toolImages, render })
    for (const id of ['a', 'b', 'c']) {
      await view(tools, id, { path: 'calculus/slides.pdf', first_page: 1, last_page: 4 })
    }
    const result = await view(tools, 'd', {
      path: 'calculus/slides.pdf',
      first_page: 5,
      last_page: 5
    })
    expect(result).toContain('No more pictures')
    expect(result).toContain('text of page 5')
    expect(toolImages.has('d')).toBe(false)
  })

  it('gives a model without vision the text only, and refuses other files', async () => {
    const toolImages = new Map<string, ImageInput[]>()
    const tools = createMaterialsTools(all(), { images: false, toolImages, render })
    const pdf = await view(tools, 'a', { path: 'calculus/slides.pdf', first_page: 1, last_page: 1 })
    expect(pdf).toContain('cannot read images')
    expect(pdf).toContain('text of page 1')
    expect(await view(tools, 'b', { path: 'diagram.PNG', first_page: 1, last_page: 1 })).toContain(
      'cannot read images'
    )
    expect(toolImages.size).toBe(0)
    expect(await view(tools, 'c', { path: 'README.md', first_page: 1, last_page: 1 })).toMatch(
      /^Error: README\.md is not a PDF/
    )
    expect(await view(tools, 'd', { path: '../x.pdf', first_page: 1, last_page: 1 })).toMatch(
      /^Error: Invalid path/
    )
  })

  it('shows the pictures to the model in the step after the tool call', async () => {
    const toolImages = new Map<string, ImageInput[]>()
    const agent: AgentTools = {
      tools: createMaterialsTools(all(), { images: true, toolImages, render }),
      instructions: 'rules',
      maxSteps: 5,
      toolImages
    }
    type Body = { messages: Array<{ role: string; content: unknown }> }
    const bodies: Body[] = []
    const sse = (frames: unknown[]): Response =>
      new Response(
        [...frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`), 'data: [DONE]\n\n'].join(
          ''
        ),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    const call = (id: string, page: number): Response =>
      sse([
        {
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id,
                    type: 'function',
                    function: {
                      name: 'materials_view',
                      arguments: JSON.stringify({
                        path: 'calculus/slides.pdf',
                        first_page: page,
                        last_page: page
                      })
                    }
                  }
                ]
              }
            }
          ]
        }
      ])
    const replies = [
      () => call('call_a', 1),
      () => call('call_b', 2),
      () => sse([{ choices: [{ index: 0, delta: { content: 'done' }, finish_reason: 'stop' }] }])
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit): Promise<Response> => {
        bodies.push(JSON.parse(String(init?.body)) as Body)
        return replies[bodies.length - 1]()
      })
    )

    const answer = await callProvider(
      [{ role: 'user', content: 'what is on the slides?' }],
      'chat',
      undefined,
      agent
    )
    vi.unstubAllGlobals()

    expect(answer).toBe('done')
    const roles = (body: Body): string[] => body.messages.map((message) => message.role)
    expect(roles(bodies[1])).toEqual(['system', 'user', 'assistant', 'tool', 'user'])
    expect(roles(bodies[2])).toEqual([
      'system',
      'user',
      'assistant',
      'tool',
      'user',
      'assistant',
      'tool',
      'user'
    ])
    const pictures = bodies[2].messages[4].content as Array<Record<string, unknown>>
    expect(pictures[0]).toEqual({ type: 'text', text: TOOL_IMAGES_NOTE })
    expect(JSON.stringify(pictures[1])).toContain('data:image/jpeg;base64,IMG1')
    expect(JSON.stringify(bodies[2].messages[7])).toContain('IMG2')
    // The earlier steps are sent again unchanged, which is what a prompt cache reuses.
    expect(bodies[2].messages.slice(0, 5)).toEqual(bodies[1].messages)
  })

  it('does not attach the same pictures twice', () => {
    const toolImages = new Map([['a', [{ mediaType: 'image/jpeg', data: 'IMG' }]]])
    const toolMessage = {
      role: 'tool' as const,
      content: [
        {
          type: 'tool-result' as const,
          toolCallId: 'a',
          toolName: 'materials_view',
          output: { type: 'text' as const, value: 'x' }
        }
      ]
    }
    const once = withToolImages([toolMessage], toolImages)
    expect(once).toHaveLength(2)
    expect(withToolImages(once, toolImages)).toEqual(once)
  })
})

describe('a dropped file that is copied (T147)', () => {
  const file = (name: string, data: string | Buffer): string => {
    const path = join(root, name)
    writeFileSync(path, data)
    return path
  }

  it('is one of plain text, short enough to go with every question', async () => {
    expect(await copyableText(file('plan.md', 'Étape 1: 熵\n'))).toBe('Étape 1: 熵\n')
    const full = '熵'.repeat(MAX_COPIED_CHARS)
    expect(await copyableText(file('full.txt', full))).toBe(full)
    expect(await copyableText(file('long.txt', `${full}x`))).toBeNull()
    expect(await copyableText(file('huge.txt', 'x'.repeat(MAX_COPIED_CHARS * 5)))).toBeNull()
  })

  it('is never a folder, a PDF, a picture, a binary, a blank or another encoding', async () => {
    expect(await copyableText(root)).toBeNull()
    expect(await copyableText(join(root, 'gone.txt'))).toBeNull()
    expect(await copyableText(file('a.pdf', 'text all the same'))).toBeNull()
    expect(await copyableText(file('a.png', 'text all the same'))).toBeNull()
    expect(await copyableText(file('a.bin', Buffer.from([65, 0, 66])))).toBeNull()
    expect(await copyableText(file('blank.txt', ' \n'))).toBeNull()
    expect(await copyableText(file('latin1.txt', Buffer.from([0x63, 0xe9, 0x0a])))).toBeNull()
  })
})
