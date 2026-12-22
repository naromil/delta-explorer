/* Memory maintenance: the dream, as in Delta Explorer's src/main/kb/ (run.ts,
 * maintenance.ts, store.ts; what it reads and when is shared, in @delta/core/dream-*).
 *
 * Notes are taken after each chat answer (notes.js). About once a day, once the user has left
 * things alone for a while, the curator files, abstracts and connects them, reading every
 * conversation and page expansion that came since the last dream, and only what is new in each.
 * Timers are browser.alarms and everything the schedule needs is stored, because the browser
 * suspends an idle background page; a running pass keeps the page awake. */

import { buildConversationMaterial, buildKbMemoryRequest, MATERIAL_SEPARATOR, materialDate } from '@delta/core/dream-material';
import {
  AUTO_BACKLOG_INTERVAL_MS,
  AUTO_CONFIG_DELAY_MS,
  AUTO_STARTUP_DELAY_MS,
  autoRetryDelayMs,
  continueDelayMs,
  DREAM_MAX_PASSES,
  dreamCheckDelayMs,
  leftOfDream,
  nextDreamAt,
  packDreamBatches
} from '@delta/core/dream-schedule';
import { KB_MEMORY_SYSTEM_PROMPT, LEARNING_PREFERENCES_FILE } from '../shared/prompts.js';
import { pageTurnIds } from '../shared/conversation.js';
import { loadSettings, resolveRole } from './config.js';
import { callProvider, resolveTarget } from './provider.js';
import { memoryAgentFor } from './memory-tools.js';
import { hasMemoryFile, writeMemory } from './memory-store.js';
import {
  listConversations,
  listUnfedConversations,
  loadConversation,
  markConversationKbFed,
  onConversationSaved
} from './conversations.js';
import {
  groupByPage,
  loadExpansionRecords,
  markExpansionsKbFed,
  onExpansionRecorded
} from './expansion-records.js';
import { keepAlive } from './keep-alive.js';

export const CURATOR_UNAVAILABLE_ERROR =
  'The Memory Maintenance model cannot use tools, so it cannot update memories. Assign one that supports tool calling.';

const ALARM_NAME = 'delta-kb-auto';
const STATE_KEY = 'deltaKbState';
const REVIEWED_KEY = 'deltaKbReviewed';
const LEGACY_KB_KEY = 'deltaKbData';

/* ---- Persisted state ---- */

function emptyState() {
  return {
    lastRunAt: null,
    lastLearnedAt: null,
    lastAnalyzed: 0,
    lastError: null,
    failedAttempts: 0,
    // When the last dream finished its queue, and whether one is still working through it.
    lastDreamAt: null,
    continuing: false,
    // When that dream began: what was written since waits for the next one.
    dreamStartedAt: null
  };
}

async function loadKbState() {
  const obj = await browser.storage.local.get(STATE_KEY);
  const raw = obj[STATE_KEY] && typeof obj[STATE_KEY] === 'object' ? obj[STATE_KEY] : emptyState();
  const iso = (v) => (typeof v === 'string' && v.trim() ? v : null);
  const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);
  return {
    lastRunAt: iso(raw.lastRunAt),
    lastLearnedAt: iso(raw.lastLearnedAt),
    lastAnalyzed: count(raw.lastAnalyzed),
    lastError: iso(raw.lastError),
    failedAttempts: count(raw.failedAttempts),
    lastDreamAt: iso(raw.lastDreamAt),
    continuing: raw.continuing === true,
    dreamStartedAt: iso(raw.dreamStartedAt)
  };
}

async function updateKbState(patch) {
  await browser.storage.local.set({ [STATE_KEY]: { ...(await loadKbState()), ...patch } });
}

/** Conversation id → keys of what a dream has read in it (`buildConversationMaterial`). */
async function loadReviewedKeys() {
  const raw = (await browser.storage.local.get(REVIEWED_KEY))[REVIEWED_KEY];
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

/** Drops the keys of conversations deleted since. */
async function saveReviewedKeys(reviewed) {
  const ids = new Set((await listConversations()).map((meta) => meta.id));
  const kept = Object.fromEntries(Object.entries(reviewed).filter(([id]) => ids.has(id)));
  await browser.storage.local.set({ [REVIEWED_KEY]: kept });
}

/* ---- Material ---- */

const ANSWER_LIMIT = 300;
const PAGE_TEXT_LIMIT = 600;
const CONTEXT_RADIUS = 80;

function clip(text, limit = ANSWER_LIMIT) {
  const value = String(text || '').trim();
  return value.length > limit ? value.slice(0, limit) + '...' : value;
}

/** A short digest (cyrb53): it only has to tell one conversation's items apart. */
function hash(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

function pageLine(page) {
  return `Page: ${page.title ? page.title + ' — ' : ''}${page.url}`;
}

/** The pages a conversation is about: what a look-up was asked on, or a canvas explores. */
function aboutLines(record) {
  const lines = [];
  if (record.source === 'lookup') {
    const page = record.lookup.page || {};
    if (page.url) lines.push(pageLine(page));
    if (record.lookup.context) lines.push(`Page text it was about: ${clip(record.lookup.context, PAGE_TEXT_LIMIT)}`);
  }
  if (record.source === 'canvas') {
    for (const card of record.canvas.cards) {
      if (card.kind !== 'page') continue;
      const turn = record.state.turns.find((item) => item.id === card.turnId);
      if (card.url) lines.push(pageLine(card));
      if (turn) lines.push(`Page text the canvas explores: ${clip(turn.content, PAGE_TEXT_LIMIT)}`);
    }
  }
  return lines;
}

function canvasNotes(record) {
  if (record.source !== 'canvas') return [];
  return record.canvas.cards.filter((card) => card.kind === 'note' && card.text.trim()).map((note) => note.text.trim());
}

function conversationMaterial(record, reviewed) {
  return buildConversationMaterial(record, {
    hash,
    about: aboutLines(record),
    notes: canvasNotes(record),
    ...(reviewed ? { reviewed } : {})
  });
}

function passageAround(context, selection) {
  const text = String(context || '').replace(/\s+/g, ' ').trim();
  const at = text.indexOf(selection);
  if (at === -1) return clip(text, CONTEXT_RADIUS * 2 + selection.length);
  return text.slice(Math.max(0, at - CONTEXT_RADIUS), at + selection.length + CONTEXT_RADIUS).trim();
}

function buildPageMaterial(group) {
  const newest = Math.max(...group.records.map((r) => r.timestamp || 0));
  const parts = [
    `Title: ${group.title || '(untitled page)'}`,
    `Date: ${materialDate(newest || Date.now())}`,
    'Source: expansions on a web page',
    `Page: ${group.url || '(unknown)'}`,
    '---'
  ];
  const entries = group.records.map((record) => {
    const ancestors = Array.isArray(record.ancestors) ? record.ancestors : [];
    return {
      term: record.selection,
      prompt: record.prompt || undefined,
      inside: ancestors.length ? ancestors[ancestors.length - 1].selection : undefined,
      context: passageAround(record.context, record.selection),
      answer: clip(record.response)
    };
  });
  parts.push('Expanded terms:');
  for (const entry of entries) {
    parts.push('- Context: ' + entry.context, '  Term: "' + entry.term + '"');
    if (entry.inside) parts.push('  Inside the answer about: "' + entry.inside + '"');
    if (entry.answer) parts.push('  Answer: ' + entry.answer);
    if (entry.prompt) parts.push('  User asked: "' + entry.prompt + '"');
  }
  return parts.join('\n');
}

function buildKbMessages(material) {
  return [
    { role: 'system', content: KB_MEMORY_SYSTEM_PROMPT },
    { role: 'user', content: buildKbMemoryRequest(material) }
  ];
}

/* ---- Queue ---- */

function hasLearningMaterial(record) {
  const pageTurns = pageTurnIds(record);
  return record.state.turns.some((turn) =>
    (turn.content.trim() !== '' && !pageTurns.has(turn.id)) || (turn.expansions || []).length > 0);
}

/** Every curatable item, newest first: conversations and pages with expansions. */
async function listItems({ unfedOnly }) {
  const metas = unfedOnly ? await listUnfedConversations() : await listConversations();
  const records = await loadExpansionRecords();
  const groups = groupByPage(unfedOnly ? records.filter((r) => !r.kbFed) : records);
  const items = [
    ...metas.map((meta) => ({ kind: 'conversation', id: meta.id, sortKey: Date.parse(meta.updatedAt) || 0 })),
    ...groups.map((group) => ({ kind: 'page', id: group.id, group, sortKey: group.updatedAt }))
  ];
  return items.sort((a, b) => b.sortKey - a.sortKey);
}

let notifyMemoryChanged = () => {};

async function curate(material) {
  const target = await resolveTarget('kb-maintenance');
  const messages = buildKbMessages(material);
  const { agent } = await memoryAgentFor('curator', target, messages, () => notifyMemoryChanged());
  if (!agent) throw new Error(CURATOR_UNAVAILABLE_ERROR);
  await callProvider(messages, 'kb-maintenance', { target, agent });
}

/** What one item gives the curator; null when there is nothing to learn from or nothing new. */
async function prepareItem(item, markFed, reviewed) {
  if (item.kind === 'page') {
    const ids = item.group.records.map((record) => record.id);
    return { text: buildPageMaterial(item.group), finish: () => markExpansionsKbFed(ids) };
  }
  const record = await loadConversation(item.id);
  // The list may predate the queue wait: an earlier pass may have curated this one.
  if (!record || (markFed && record.kbFed)) return null;
  const material = hasLearningMaterial(record)
    ? conversationMaterial(record, markFed ? new Set(reviewed[record.id] || []) : undefined)
    : null;
  if (!material?.fresh) {
    if (markFed) await markConversationKbFed(record.id, record.updatedAt);
    return null;
  }
  return {
    text: material.text,
    finish: () => {
      reviewed[record.id] = material.keys;
      return markConversationKbFed(record.id, record.updatedAt);
    }
  };
}

/**
 * Curates items, several to a pass. With `markFed` only what is new since the last dream is
 * read, and each finished pass marks its items, so an interrupted run keeps its progress;
 * without it (a manual re-analysis) everything is read whole.
 */
async function runKbAnalysis(items, { markFed, maxPasses = Infinity }) {
  const reviewed = markFed ? await loadReviewedKeys() : {};
  const prepared = [];
  for (const item of items) {
    const ready = await prepareItem(item, markFed, reviewed);
    if (ready) prepared.push({ ...ready, chars: ready.text.length });
  }
  let analyzed = 0;
  for (const batch of packDreamBatches(prepared).slice(0, maxPasses)) {
    await curate(batch.map((item) => item.text).join(MATERIAL_SEPARATOR));
    if (markFed) {
      for (const item of batch) await item.finish();
      await saveReviewedKeys(reviewed);
    }
    analyzed += batch.length;
  }
  return { conversationsAnalyzed: analyzed };
}

/* ---- Scheduler ---- */

let running = false;
let queue = Promise.resolve();
let pendingCount = 0;

function runExclusive(task) {
  const result = queue.then(task, task);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

async function countPending() {
  return (await listItems({ unfedOnly: true })).length;
}

/** The last thing the user asked or expanded; a dream waits until they have left things alone. */
async function lastMaterialAt() {
  const [metas, records] = await Promise.all([listConversations(), loadExpansionRecords()]);
  const times = [...metas.map((meta) => Date.parse(meta.updatedAt) || 0), ...records.map((record) => record.timestamp || 0)];
  return times.length > 0 ? times.reduce((a, b) => Math.max(a, b)) : null;
}

async function dueAt(state) {
  const now = Date.now();
  const last = await lastMaterialAt();
  // A date ahead of the clock must not hold the dream back.
  return nextDreamAt({ lastDreamAt: state.lastDreamAt, lastSaveAt: last === null ? null : Math.min(last, now), now });
}

async function buildStatus() {
  const [state, settings, role] = await Promise.all([loadKbState(), loadSettings(), resolveRole('kb-maintenance')]);
  return {
    enabled: settings.kbAutoMaintain,
    configured: role !== null,
    state: running ? 'running' : state.lastError ? 'error' : 'idle',
    pending: pendingCount,
    lastLearnedAt: state.lastLearnedAt,
    lastAnalyzed: state.lastAnalyzed,
    lastError: state.lastError,
    nextDreamAt: pendingCount > 0 ? new Date(await dueAt(state)).toISOString() : null
  };
}

function broadcast(message) {
  browser.runtime.sendMessage(message).catch(() => { /* no page is listening */ });
}

async function publishStatus() {
  const status = await buildStatus();
  broadcast({ type: 'kbStatusChanged', status });
  return status;
}

export async function getKbStatus() {
  pendingCount = await countPending();
  return buildStatus();
}

async function refreshStatus() {
  pendingCount = await countPending();
  return publishStatus();
}

function schedule(delayMs) {
  browser.alarms.create(ALARM_NAME, { when: Date.now() + Math.max(1000, delayMs) });
}

/** Looks again when the dream is due, or in an hour at most. */
async function planNextCheck() {
  schedule(dreamCheckDelayMs(await dueAt(await loadKbState()), Date.now()));
}

async function learningOn() {
  const [settings, role] = await Promise.all([loadSettings(), resolveRole('kb-maintenance')]);
  return settings.kbAutoMaintain && role !== null;
}

/** One bounded run of the dream. It re-reads everything it depends on, so a stale alarm does no wrong work. */
async function runDream() {
  // Claimed before the first await: two alarms must never start overlapping runs.
  if (running) { schedule(AUTO_BACKLOG_INTERVAL_MS); return; }
  running = true;
  const release = keepAlive();
  try {
    if (!(await learningOn())) return;
    const state = await loadKbState();
    if (!state.continuing && (await dueAt(state)) > Date.now()) { await planNextCheck(); return; }
    const startedAt = (state.continuing && Date.parse(state.dreamStartedAt)) || Date.now();
    const all = await listItems({ unfedOnly: true });
    pendingCount = all.length;
    const items = state.continuing ? leftOfDream(all, startedAt, (item) => item.sortKey) : all;
    if (items.length === 0) {
      // The rest was written to meanwhile: this dream is done, unless it never read anything.
      if (state.continuing) {
        await updateKbState({ continuing: false, ...(state.failedAttempts === 0 ? { lastDreamAt: new Date().toISOString() } : {}) });
      }
      if (all.length > 0) await planNextCheck();
      return;
    }
    await updateKbState({ dreamStartedAt: new Date(startedAt).toISOString() });
    await publishStatus();
    const result = await runExclusive(() => runKbAnalysis(items, { markFed: true, maxPasses: DREAM_MAX_PASSES }));
    const now = new Date().toISOString();
    const waiting = await listItems({ unfedOnly: true });
    pendingCount = waiting.length;
    // A run that read nothing has nothing left it can read.
    const unfinished = result.conversationsAnalyzed > 0
      && leftOfDream(waiting, startedAt, (item) => item.sortKey).length > 0;
    await updateKbState({
      lastRunAt: now,
      ...(result.conversationsAnalyzed > 0 ? { lastLearnedAt: now } : {}),
      lastAnalyzed: result.conversationsAnalyzed,
      lastError: null,
      failedAttempts: 0,
      // The dream is over once its queue is; until then it continues shortly.
      ...(unfinished ? {} : { lastDreamAt: now }),
      continuing: unfinished
    });
    if (unfinished) schedule(continueDelayMs(await lastMaterialAt(), Date.now()));
    else if (pendingCount > 0) await planNextCheck();
  } catch (err) {
    const failedAttempts = (await loadKbState()).failedAttempts + 1;
    // A failed dream is retried with backoff, still as the same dream.
    await updateKbState({
      lastRunAt: new Date().toISOString(),
      lastError: err?.message || String(err),
      failedAttempts,
      continuing: true
    });
    schedule(autoRetryDelayMs(failedAttempts));
  } finally {
    running = false;
    release();
    await publishStatus().catch(() => {});
  }
}

/** New material, and a sign the user is in a session: a dream that is due waits until they are done. */
async function handleNewMaterial() {
  if (running || !(await learningOn())) return;
  // A retry or the rest of a dream keeps its own time.
  if ((await loadKbState()).continuing && (await browser.alarms.get(ALARM_NAME))) return;
  await planNextCheck();
}

/** Enabling learning or assigning the model takes effect without waiting for the next chat. */
export async function handleConfigChanged() {
  const status = await refreshStatus();
  if (!status.enabled || !status.configured) {
    browser.alarms.clear(ALARM_NAME);
    return;
  }
  if (status.pending > 0) schedule(AUTO_CONFIG_DELAY_MS);
}

/* ---- Manual runs ---- */

async function manualRun(items, markFed) {
  const release = keepAlive();
  running = true;
  await publishStatus();
  try {
    const result = await runExclusive(() => runKbAnalysis(items, { markFed }));
    if (result.conversationsAnalyzed > 0) {
      const now = new Date().toISOString();
      await updateKbState({ lastRunAt: now, lastLearnedAt: now, lastAnalyzed: result.conversationsAnalyzed, lastError: null, failedAttempts: 0 });
    }
    return result;
  } finally {
    running = false;
    release();
    await refreshStatus();
  }
}

/** Analyze now: the dream at once, over every queued item. */
export async function analyzePending() {
  return manualRun(await listItems({ unfedOnly: true }), true);
}

/** Re-Analyze: the most recent `count` items, fed or not. */
export async function reanalyzeRecent(count) {
  const n = Math.max(1, Math.trunc(Number(count) || 1));
  return manualRun((await listItems({ unfedOnly: false })).slice(0, n), false);
}

export async function countCuratableItems() {
  return (await listItems({ unfedOnly: false })).length;
}

/* ---- Lifecycle ---- */

let started = false;

/** The earlier extension learned one prompt; it becomes the learning-preferences note, once. */
async function migrateLegacyKbPrompt() {
  const obj = await browser.storage.local.get(LEGACY_KB_KEY);
  const legacy = obj[LEGACY_KB_KEY];
  if (!legacy) return;
  const prompt = typeof legacy.prompt === 'string' ? legacy.prompt.trim() : '';
  if (prompt && !(await hasMemoryFile(LEARNING_PREFERENCES_FILE))) {
    await writeMemory(LEARNING_PREFERENCES_FILE, `# Learning preferences\n\n${prompt}\n`);
  }
  await browser.storage.local.remove(LEGACY_KB_KEY);
}

export function startKbAutoMaintenance(onMemoryChanged) {
  if (started) return;
  started = true;
  notifyMemoryChanged = onMemoryChanged;
  onConversationSaved((record) => { if (!record.kbFed) handleNewMaterial().catch(() => {}); });
  onExpansionRecorded(() => handleNewMaterial().catch(() => {}));
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) runDream().catch((err) => console.warn('The dream failed:', err));
  });
  (async () => {
    await migrateLegacyKbPrompt().catch((err) => console.warn('KB prompt migration failed:', err));
    const status = await refreshStatus();
    if (!status.enabled || !status.configured || status.pending === 0) return;
    const existing = await browser.alarms.get(ALARM_NAME);
    if (existing) return;
    const state = await loadKbState();
    const delay = state.continuing ? 0 : dreamCheckDelayMs(await dueAt(state), Date.now());
    schedule(Math.max(AUTO_STARTUP_DELAY_MS, delay));
  })().catch((err) => console.warn('Failed to start automatic Memory maintenance:', err));
}
