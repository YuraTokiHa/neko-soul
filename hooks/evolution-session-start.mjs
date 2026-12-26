#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { resolveEvolutionPaths, isEvolutionFlagOn } from '../lib/evolution-paths.mjs';

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(HOOKS_DIR, '..');
const DISTILL_SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'subconscious-distill.mjs');

const DEFAULT_COOLDOWN_HOURS = 6;
const LOCK_STALE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 3;
const MAX_BYTES = 950;

function writeJson(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function readStdinJson() {
  return new Promise((resolve) => {
    let data = '';
    const timer = setTimeout(() => resolve({}), 800);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(data.trim() ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve({});
    });
  });
}

export function extractRecentNotes(draftPath) {
  if (!fs.existsSync(draftPath)) return [];
  const raw = fs.readFileSync(draftPath, 'utf8');
  const start = raw.indexOf('## 随手记');
  if (start === -1) return [];
  const end = raw.indexOf('## 性格提议', start);
  const section = end === -1 ? raw.slice(start) : raw.slice(start, end);

  const items = [];
  for (const line of section.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('##') || trimmed.startsWith('<!--')) continue;
    if (!trimmed.startsWith('- ')) continue;
    if (trimmed.includes('[性格提议]')) continue;
    items.push(trimmed);
  }
  return items.slice(-MAX_ITEMS);
}

export function buildEvolutionInjection(items) {
  if (items.length === 0) return '';
  const header =
    '<evolution-draft>\n以下是你进化草稿箱里最近记下的随手感悟（供延续思路参考，主角色卡仍以 AGENTS.md 为准）：';
  const footer = '</evolution-draft>';
  const selected = [];
  let bytes = Buffer.byteLength(header + '\n' + footer, 'utf8');

  for (let i = items.length - 1; i >= 0; i--) {
    const line = items[i];
    const lineBytes = Buffer.byteLength(line + '\n', 'utf8');
    if (bytes + lineBytes > MAX_BYTES) break;
    selected.unshift(line);
    bytes += lineBytes;
  }
  if (selected.length === 0) return '';
  return `${header}\n${selected.join('\n')}\n${footer}`;
}

function resolveCooldownMs(env = process.env) {
  const hours = Number(env.EVOLUTION_COOLDOWN_HOURS);
  const effective = Number.isFinite(hours) && hours >= 0 ? hours : DEFAULT_COOLDOWN_HOURS;
  return effective * 60 * 60 * 1000;
}

function maybeTriggerBackgroundDistill(conversationId, paths, env = process.env) {
  if (!fs.existsSync(DISTILL_SCRIPT)) return;
  try {
    if (fs.existsSync(paths.lockPath)) {
      const lockStat = fs.statSync(paths.lockPath);
      if (Date.now() - lockStat.mtimeMs < LOCK_STALE_MS) return;
    }
    let lastRunAt = 0;
    if (fs.existsSync(paths.statePath)) {
      const state = JSON.parse(fs.readFileSync(paths.statePath, 'utf8'));
      lastRunAt = Number(state.lastRunAt || 0);
    }
    if (Date.now() - lastRunAt < resolveCooldownMs(env)) return;

    const args = [DISTILL_SCRIPT];
    if (conversationId) args.push('--exclude', String(conversationId));

    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: 'ignore',
      env: {
        ...env,
        EVOLUTION_SUBCONSCIOUS_RUNNING: '1',
        NEKO_HOOKS_OFF: '1'
      }
    });
    child.unref();
  } catch {
    // never block SessionStart
  }
}

export function runEvolutionSessionStart(payload = {}, options = {}) {
  const env = options.env || process.env;
  if (
    isEvolutionFlagOn('EVOLUTION_SUBCONSCIOUS_RUNNING', env) ||
    isEvolutionFlagOn('EVOLUTION_HOOKS_OFF', env) ||
    isEvolutionFlagOn('NEKO_HOOKS_OFF', env)
  ) {
    return {};
  }

  const paths = resolveEvolutionPaths(env);
  if (!options.skipTrigger) {
    maybeTriggerBackgroundDistill(payload.conversationId || '', paths, env);
  }

  const items = extractRecentNotes(paths.draftPath);
  const text = buildEvolutionInjection(items);
  if (!text) return {};

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: text
        }
      }
    ]
  };
}

async function main() {
  const payload = await readStdinJson();
  try {
    writeJson(runEvolutionSessionStart(payload));
  } catch {
    writeJson({});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
