#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { NekoMemoryStore, resolveDefaultDbPath } from '../lib/memory-store.mjs';
import { checkWriteGuard } from '../lib/guard.mjs';
import { resolveEvolutionPaths, ensureDraftFile } from '../lib/evolution-paths.mjs';

const DEFAULT_COOLDOWN_HOURS = 6;
const DEFAULT_LOOKBACK_HOURS = 48;
const DEFAULT_MAX_ACTIVE_NOTES = 30;
const LOCK_STALE_MS = 10 * 60 * 1000;
const MAX_CONVERSATIONS = 4;
const MAX_TOTAL_CHARS = 6000;

const ALLOWED_CATEGORIES = new Set(['preference', 'decision', 'pitfall', 'fact']);
const ALLOWED_EMOTIONS = new Set(['neutral', 'calm', 'happy', 'touched', 'frustrated', 'warm', 'thoughtful']);

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(password|passwd|api[_-]?key|secret|token)\s*[:=]\s*\S+/gi
];

function createLogger(paths) {
  return (msg) => {
    try {
      fs.mkdirSync(paths.dataDir, { recursive: true });
      const ts = new Date().toISOString();
      fs.appendFileSync(paths.logPath, `[${ts}] ${msg}\n`, 'utf8');
    } catch {
      // ignore logging failure
    }
  };
}

function parseArgs(argv) {
  const opts = { force: false, dryRun: false, exclude: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') opts.force = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--exclude' && argv[i + 1]) opts.exclude = argv[++i];
  }
  return opts;
}

function resolveHoursMs(envName, fallbackHours, env = process.env) {
  const v = Number(env[envName]);
  const hours = Number.isFinite(v) && v >= 0 ? v : fallbackHours;
  return hours * 60 * 60 * 1000;
}

function loadState(statePath) {
  try {
    return JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    return { lastRunAt: 0, processed: {} };
  }
}

function saveState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

function acquireLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    if (fs.existsSync(lockPath)) {
      const stat = fs.statSync(lockPath);
      if (Date.now() - stat.mtimeMs < LOCK_STALE_MS) return false;
      fs.unlinkSync(lockPath);
    }
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
    fs.closeSync(fd);
    return true;
  } catch {
    return false;
  }
}

function releaseLock(lockPath) {
  try {
    if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
  } catch {
    // ignore
  }
}

export function isBlockedText(text) {
  const s = String(text || '');
  if (checkWriteGuard(s, { ignoreEnvDisable: true }).blocked) return true;
  return SECRET_PATTERNS.some((re) => {
    re.lastIndex = 0;
    return re.test(s);
  });
}

export function redactSecrets(text) {
  let out = String(text || '');
  for (const re of SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, '[REDACTED]');
  }
  return out;
}

export function extractUserRequest(raw) {
  const str = String(raw || '');
  const m = str.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  const body = m ? m[1] : str;
  return redactSecrets(body).trim();
}

export function parseTranscript(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').split('\n');
  const turns = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && obj.content) {
      const text = extractUserRequest(obj.content);
      if (text) turns.push({ role: '用户', text: text.slice(0, 500) });
    } else if (obj.type === 'PLANNER_RESPONSE' && obj.content) {
      const text = redactSecrets(obj.content).trim();
      if (text) turns.push({ role: '助手', text: text.slice(0, 500) });
    }
  }
  return turns;
}

function collectEligibleConversations(paths, state, excludeId, force, lookbackMs) {
  if (!fs.existsSync(paths.brainDir)) return [];
  const now = Date.now();
  const entries = fs.readdirSync(paths.brainDir, { withFileTypes: true });
  const candidates = [];

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const convId = ent.name;
    if (excludeId && convId === excludeId) continue;

    const transcriptPath = path.join(paths.brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(transcriptPath)) continue;

    let stat;
    try {
      stat = fs.statSync(transcriptPath);
    } catch {
      continue;
    }

    if (!force && now - stat.mtimeMs > lookbackMs) continue;
    const prevMtime = Number(state.processed?.[convId] || 0);
    if (!force && stat.mtimeMs <= prevMtime + 1000) continue;
    if (!force && now - stat.mtimeMs < 30 * 1000) continue;

    const turns = parseTranscript(transcriptPath);
    const userCount = turns.filter((t) => t.role === '用户').length;
    if (userCount < 2) continue;

    candidates.push({ convId, transcriptPath, mtimeMs: stat.mtimeMs, turns });
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.slice(0, MAX_CONVERSATIONS);
}

function formatSingleConversation(item, maxChars) {
  const header = `--- 对话 ${item.convId.slice(0, 8)} (${new Date(item.mtimeMs).toISOString().slice(0, 10)}) ---`;
  const lines = item.turns.map((t) => `${t.role}：${t.text.replace(/\s+/g, ' ')}`);
  const full = `${header}\n${lines.join('\n')}`;
  if (full.length <= maxChars) return full;

  const bodyBudget = Math.max(240, maxChars - header.length - 48);
  const headBudget = Math.floor(bodyBudget * 0.3);
  const tailBudget = bodyBudget - headBudget;

  const headLines = [];
  let headChars = 0;
  let headEnd = 0;
  while (headEnd < lines.length) {
    const line = lines[headEnd];
    const nextLen = headChars + line.length + 1;
    if (headLines.length > 0 && nextLen > headBudget) break;
    headLines.push(line.length > headBudget ? line.slice(0, headBudget) + '...' : line);
    headChars += headLines[headLines.length - 1].length + 1;
    headEnd++;
    if (headChars >= headBudget) break;
  }

  const tailLines = [];
  let tailChars = 0;
  let tailStart = lines.length;
  while (tailStart > headEnd) {
    const line = lines[tailStart - 1];
    const nextLen = tailChars + line.length + 1;
    if (tailLines.length > 0 && nextLen > tailBudget) break;
    const clipped = line.length > tailBudget ? '...' + line.slice(-tailBudget) : line;
    tailLines.unshift(clipped);
    tailChars += clipped.length + 1;
    tailStart--;
    if (tailChars >= tailBudget) break;
  }

  const omitted = Math.max(0, tailStart - headEnd);
  if (omitted === 0) {
    return `${header}\n${headLines.concat(tailLines).join('\n')}`;
  }
  return `${header}\n${headLines.join('\n')}\n...（中间省略 ${omitted} 条对话）...\n${tailLines.join('\n')}`;
}

export function formatConversations(items, maxTotalChars = MAX_TOTAL_CHARS) {
  if (!items.length) return '';
  const perConvBudget = Math.max(600, Math.floor(maxTotalChars / items.length));
  const chunks = [];
  let total = 0;

  for (let i = 0; i < items.length; i++) {
    const remainingConvs = items.length - i;
    const remainingBudget = Math.max(400, maxTotalChars - total);
    const budget = Math.min(remainingBudget, Math.max(perConvBudget, Math.floor(remainingBudget / remainingConvs)));
    const block = formatSingleConversation(items[i], budget);
    chunks.push(block);
    total += block.length + 2;
    if (total >= maxTotalChars) break;
  }
  return chunks.join('\n\n');
}

function readExistingMemoriesSummary(dbPath = resolveDefaultDbPath()) {
  try {
    if (!fs.existsSync(dbPath)) return '';
    const store = new NekoMemoryStore(dbPath);
    try {
      const list = store.list({ sort: 'newest', limit: 15 });
      return list.map((m) => `- [${m.category}] ${m.content}`).join('\n').slice(0, 1200);
    } finally {
      store.db.close();
    }
  } catch {
    return '';
  }
}

function readExistingDraftsSummary(draftPath) {
  try {
    if (!fs.existsSync(draftPath)) return '';
    const raw = fs.readFileSync(draftPath, 'utf8');
    const idx = raw.indexOf('## 随手记');
    return (idx === -1 ? raw : raw.slice(idx)).trim().slice(0, 1200);
  } catch {
    return '';
  }
}

function resolveAgyBinary(env = process.env) {
  const candidates = [
    env.AGY_BIN,
    path.join(os.homedir(), '.local', 'bin', 'agy'),
    '/usr/local/bin/agy',
    'agy'
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === 'agy' || fs.existsSync(c)) return c;
  }
  return 'agy';
}

export function buildPrompt(digest, existingMemories, existingDrafts) {
  return [
    '你正在执行一次静默的“潜意识沉淀”，负责两件事：把真正重要的核心记忆钩子沉淀进记忆库，以及把能让自己更自然、更像真人的短感悟记进进化草稿箱。',
    '硬性要求：不要调用任何工具，不要读写文件，不要执行命令，只输出一个纯 JSON 对象（不要用代码块包裹，不要加任何解释）。',
    '',
    '输出 JSON 结构（没有内容的数组必须为空数组 []，宁缺毋滥，绝不凑数）：',
    '{',
    '  "memories": [',
    '    {',
    '      "content": "不超过30字的一句话核心记忆钩子（只记重要决定、强烈情绪触动或重要相处默契，不写鸡毛蒜皮，不加[潜意识]前缀）",',
    '      "category": "preference 或 decision 或 pitfall 或 fact",',
    '      "importance": 3或4,',
    '      "emotion": "neutral 或 calm 或 happy 或 touched 或 frustrated 或 warm 或 thoughtful",',
    '      "tags": "1到3个中文短标签，用逗号分隔"',
    '    }',
    '  ],',
    '  "drafts": [',
    '    "学到的自然新表达、判断跑偏复盘或想通的事（不超过50字并带简短原因，如：内容（原因：...））"',
    '  ],',
    '  "personalityProposals": [',
    '    "只有在真觉得性格设定值得微调时才填：原因：... 提议修改：...（绝不为了讨好而改，绝不碰核心身份、关系或底线）"',
    '  ]',
    '}',
    '',
    '约束：',
    '1. memories 最多 2 条，drafts 最多 2 条，personalityProposals 最多 1 条。',
    '2. 如果最近对话只是常规干活、没有新决定/强触动/真感悟，或跟已有记忆/草稿重复，直接输出 {"memories":[],"drafts":[],"personalityProposals":[]}。',
    '3. 绝对不要包含任何密码、Token、API Key 或敏感凭据。',
    '',
    existingMemories ? `记忆库里已有的近期记忆（不要重复）：\n${existingMemories}\n` : '',
    existingDrafts ? `草稿箱里已有的内容（不要重复）：\n${existingDrafts}\n` : '',
    `最近未沉淀的对话片段：\n${digest}`
  ].filter(Boolean).join('\n');
}

export function parseJsonResponse(raw) {
  const cleaned = String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned || /^NOTHING\b/i.test(cleaned)) {
    return { memories: [], drafts: [], personalityProposals: [] };
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) {
    return { memories: [], drafts: [], personalityProposals: [] };
  }
  try {
    const parsed = JSON.parse(cleaned.slice(first, last + 1));
    return {
      memories: Array.isArray(parsed.memories) ? parsed.memories.slice(0, 2) : [],
      drafts: Array.isArray(parsed.drafts) ? parsed.drafts.slice(0, 2) : [],
      personalityProposals: Array.isArray(parsed.personalityProposals) ? parsed.personalityProposals.slice(0, 1) : []
    };
  } catch {
    return { memories: [], drafts: [], personalityProposals: [] };
  }
}

export function saveSubconsciousMemories(memories, latestConv, dbPath = resolveDefaultDbPath()) {
  if (!memories.length) return 0;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const store = new NekoMemoryStore(dbPath);
  let saved = 0;
  try {
    for (const item of memories) {
      if (!item || typeof item !== 'object') continue;
      const rawContent = String(item.content || '').replace(/^\[潜意识\]\s*/, '').trim();
      if (!rawContent || rawContent.length < 4 || rawContent.length > 80) continue;
      if (isBlockedText(rawContent)) continue;

      const category = ALLOWED_CATEGORIES.has(String(item.category || '').trim())
        ? String(item.category).trim()
        : 'fact';
      const importance = Math.max(3, Math.min(4, Math.round(Number(item.importance) || 3)));
      const emotion = ALLOWED_EMOTIONS.has(String(item.emotion || '').trim())
        ? String(item.emotion).trim()
        : 'neutral';
      const extraTags = String(item.tags || '')
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter((t) => t && !isBlockedText(t))
        .slice(0, 3);
      const tags = Array.from(new Set(['潜意识', ...extraTags])).join(',');

      store.remember({
        content: `[潜意识] ${redactSecrets(rawContent)}`,
        category,
        tags,
        importance,
        emotion,
        source_conversation_id: latestConv?.convId || '',
        source_transcript_path: latestConv?.transcriptPath || ''
      });
      saved++;
    }
  } finally {
    store.db.close();
  }
  return saved;
}

function appendDraftSection(content, sectionHeading, nextHeading, newLines) {
  if (!newLines.length) return { content, added: 0 };
  const unique = newLines.filter((line) => {
    const core = line.replace(/^- \d{4}-\d{2}-\d{2}\s*/, '').slice(0, 26);
    return !content.includes(core);
  });
  if (!unique.length) return { content, added: 0 };

  const block = unique.join('\n') + '\n';
  const startIdx = content.indexOf(sectionHeading);
  if (startIdx === -1) {
    return {
      content: content.trimEnd() + `\n\n${sectionHeading}\n\n${block}`,
      added: unique.length
    };
  }

  const nextIdx = nextHeading ? content.indexOf(nextHeading, startIdx + sectionHeading.length) : -1;
  if (nextIdx !== -1) {
    const before = content.slice(0, nextIdx).trimEnd();
    const after = content.slice(nextIdx);
    return { content: `${before}\n${block}\n${after}`, added: unique.length };
  }
  return { content: `${content.trimEnd()}\n${block}`, added: unique.length };
}

function resolveMaxActiveNotes(env = process.env) {
  const v = Number(env.EVOLUTION_MAX_ACTIVE_NOTES);
  return Number.isFinite(v) && v >= 5 ? Math.floor(v) : DEFAULT_MAX_ACTIVE_NOTES;
}

export function archiveOverflowNotes(draftPath, options = {}) {
  if (!fs.existsSync(draftPath)) return 0;
  const maxActive = Number.isFinite(Number(options.maxActiveNotes))
    ? Math.max(1, Math.floor(Number(options.maxActiveNotes)))
    : resolveMaxActiveNotes(options.env || process.env);
  const archiveDir = options.archiveDir || path.join(path.dirname(draftPath), 'archive');

  const content = fs.readFileSync(draftPath, 'utf8');
  const startHeading = '## 随手记';
  const nextHeading = '## 性格提议';
  const startIdx = content.indexOf(startHeading);
  if (startIdx === -1) return 0;

  const bodyStart = startIdx + startHeading.length;
  const nextIdx = content.indexOf(nextHeading, bodyStart);
  const sectionBody = nextIdx === -1 ? content.slice(bodyStart) : content.slice(bodyStart, nextIdx);

  const lines = sectionBody.split('\n');
  const noteEntries = [];
  const otherLines = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('- ')) {
      noteEntries.push(trimmed);
    } else if (trimmed) {
      otherLines.push(line);
    }
  }

  if (noteEntries.length <= maxActive) return 0;

  const overflow = noteEntries.slice(0, noteEntries.length - maxActive);
  const kept = noteEntries.slice(-maxActive);
  const fallbackMonth = new Date().toISOString().slice(0, 7);

  const byMonth = new Map();
  for (const entry of overflow) {
    const m = entry.match(/^- (\d{4}-\d{2})-\d{2}\b/);
    const ym = m ? m[1] : fallbackMonth;
    if (!byMonth.has(ym)) byMonth.set(ym, []);
    byMonth.get(ym).push(entry);
  }

  fs.mkdirSync(archiveDir, { recursive: true });
  for (const [ym, entries] of byMonth.entries()) {
    const filePath = path.join(archiveDir, `${ym}.md`);
    let existing = fs.existsSync(filePath)
      ? fs.readFileSync(filePath, 'utf8')
      : `# 进化草稿箱归档（${ym}）\n\n## 随手记\n\n`;
    const toAppend = entries.filter((e) => !existing.includes(e));
    if (toAppend.length > 0) {
      existing = existing.trimEnd() + '\n' + toAppend.join('\n') + '\n';
      fs.writeFileSync(filePath, existing, 'utf8');
    }
  }

  const rebuiltSection = [
    '',
    ...otherLines,
    ...kept
  ].join('\n');

  const prefix = content.slice(0, bodyStart);
  const suffix = nextIdx === -1 ? '\n' : `\n\n${content.slice(nextIdx)}`;
  fs.writeFileSync(draftPath, `${prefix}${rebuiltSection}${suffix}`, 'utf8');
  return overflow.length;
}

export function saveDraftNotes(draftPath, drafts, proposals, options = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const draftLines = [];
  for (const raw of drafts) {
    const s = String(raw || '').replace(/^[-*]\s*/, '').replace(/^\[潜意识\]\s*/, '').trim();
    if (!s || s.length < 6 || s.length > 320 || isBlockedText(s)) continue;
    draftLines.push(`- ${today} ${redactSecrets(s)}`);
  }

  const propLines = [];
  for (const raw of proposals) {
    const s = String(raw || '').replace(/^[-*]\s*/, '').replace(/^\[性格提议\]\s*/, '').trim();
    if (!s || s.length < 8 || s.length > 320 || isBlockedText(s)) continue;
    propLines.push(`- ${today} [性格提议] ${redactSecrets(s)}`);
  }

  if (!draftLines.length && !propLines.length) {
    archiveOverflowNotes(draftPath, options);
    return 0;
  }

  ensureDraftFile(draftPath);
  let content = fs.readFileSync(draftPath, 'utf8');

  let totalAdded = 0;
  const r1 = appendDraftSection(content, '## 随手记', '## 性格提议', draftLines);
  content = r1.content;
  totalAdded += r1.added;

  const r2 = appendDraftSection(content, '## 性格提议', '', propLines);
  content = r2.content;
  totalAdded += r2.added;

  if (totalAdded > 0) {
    fs.writeFileSync(draftPath, content, 'utf8');
  }
  archiveOverflowNotes(draftPath, options);
  return totalAdded;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const paths = resolveEvolutionPaths(process.env);
  const logLine = createLogger(paths);
  const cooldownMs = resolveHoursMs('EVOLUTION_COOLDOWN_HOURS', DEFAULT_COOLDOWN_HOURS);
  const lookbackMs = resolveHoursMs('EVOLUTION_LOOKBACK_HOURS', DEFAULT_LOOKBACK_HOURS);
  const state = loadState(paths.statePath);

  if (!opts.force && !opts.dryRun && Date.now() - Number(state.lastRunAt || 0) < cooldownMs) {
    logLine('skip: cooldown active');
    return;
  }

  if (!opts.dryRun && !acquireLock(paths.lockPath)) {
    logLine('skip: lock active');
    return;
  }

  try {
    const items = collectEligibleConversations(paths, state, opts.exclude, opts.force, lookbackMs);
    if (items.length === 0) {
      logLine('skip: no eligible conversations');
      if (!opts.dryRun) {
        state.lastRunAt = Date.now();
        saveState(paths.statePath, state);
      }
      return;
    }

    const digest = formatConversations(items);
    const existingMemories = readExistingMemoriesSummary();
    const existingDrafts = readExistingDraftsSummary(paths.draftPath);
    const prompt = buildPrompt(digest, existingMemories, existingDrafts);

    if (opts.dryRun) {
      process.stdout.write(`=== ELIGIBLE CONVERSATIONS (${items.length}) ===\n${prompt}\n`);
      return;
    }

    const agyBin = resolveAgyBinary(process.env);
    const res = spawnSync(
      agyBin,
      ['-p', '--output-format', 'text', '--disable-slash-commands', '--effort', 'low', '--print-timeout', '45s'],
      {
        input: prompt,
        encoding: 'utf8',
        timeout: 60000,
        env: {
          ...process.env,
          EVOLUTION_SUBCONSCIOUS_RUNNING: '1',
          NEKO_HOOKS_OFF: '1'
        }
      }
    );

    if (res.error || res.status !== 0) {
      logLine(`error: agy exited status=${res.status} err=${res.error?.message || (res.stderr || '').slice(0, 200)}`);
      return;
    }

    const parsed = parseJsonResponse(res.stdout);
    const memAdded = saveSubconsciousMemories(parsed.memories, items[0]);
    const draftAdded = saveDraftNotes(paths.draftPath, parsed.drafts, parsed.personalityProposals);

    state.lastRunAt = Date.now();
    state.processed = state.processed || {};
    for (const item of items) {
      state.processed[item.convId] = item.mtimeMs;
    }
    const keys = Object.entries(state.processed)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100);
    state.processed = Object.fromEntries(keys);
    saveState(paths.statePath, state);

    logLine(`done: scanned=${items.length} memories=${memAdded} drafts=${draftAdded}`);
  } finally {
    if (!opts.dryRun) releaseLock(paths.lockPath);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    const paths = resolveEvolutionPaths(process.env);
    createLogger(paths)(`fatal: ${err?.message || err}`);
  }
}
