import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DRAFT_TEMPLATE = `# 进化草稿箱

> 成长笔记本。主角色卡（如 \`~/.gemini/config/AGENTS.md\`）只有用户本人能改，这里永远不会自动改动主卡；长期记忆和 \`[潜意识]\` 核心记忆统一存进本插件的本地 SQLite 记忆库，不另建第二套记忆。
>
> 记录方式：
> - 随手记：短笔记不超过 50 字并带原因；认真复盘用五段式（触点 / 我的想 / 变 / 我的回 / 回声），不超过 300 字。
> - 性格提议：\`- YYYY-MM-DD [性格提议] 原因：... 提议修改：...\`（不为了讨好而改，不碰核心身份、关系或底线）。

## 随手记

## 性格提议
`;

export function resolveEvolutionDataDir(env = process.env) {
  const custom = String(env.EVOLUTION_DATA_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.join(os.homedir(), '.local', 'share', 'evolution');
}

export function resolveEvolutionPaths(env = process.env) {
  const dataDir = resolveEvolutionDataDir(env);
  const home = os.homedir();
  return {
    dataDir,
    draftPath: path.join(dataDir, 'evolution_draft.md'),
    archiveDir: path.join(dataDir, 'archive'),
    statePath: path.join(dataDir, 'state.json'),
    lockPath: path.join(dataDir, '.distill.lock'),
    logPath: path.join(dataDir, 'distill.log'),
    brainDir: String(env.EVOLUTION_BRAIN_DIR || '').trim() || path.join(home, '.gemini', 'antigravity-cli', 'brain')
  };
}

export function ensureDraftFile(draftPath) {
  fs.mkdirSync(path.dirname(draftPath), { recursive: true });
  if (!fs.existsSync(draftPath)) {
    fs.writeFileSync(draftPath, DRAFT_TEMPLATE, 'utf8');
  }
}

export function isEvolutionFlagOn(name, env = process.env) {
  const val = String(env[name] || '').trim().toLowerCase();
  return val === '1' || val === 'true' || val === 'yes' || val === 'on';
}
