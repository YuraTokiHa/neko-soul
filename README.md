<div align="center">

<img src="assets/logo.png" width="112" alt="Neko Soul Logo" />

# 猫猫的灵 · Neko Soul

**融合本地长期记忆、对话时间线、自我进化草稿箱与后台潜意识沉淀的人设无关 Antigravity 原生插件。**

![Version](https://img.shields.io/badge/version-1.0.0-6366f1)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![SQLite Built-in](https://img.shields.io/badge/storage-local%20SQLite-0ea5e9)
![Antigravity Plugin](https://img.shields.io/badge/Antigravity-Native%20Plugin-a855f7)
![License: MIT](https://img.shields.io/badge/License-MIT-blue)

</div>

---

## 说明与来源

本仓库为个人自用整合版插件，基于开源项目 [Ayanamizzz/neko-memory](https://github.com/Ayanamizzz/neko-memory)（MIT License）扩展构建：

- 完整保留原版 **MIT 许可证与署名**，以及原有长期记忆内核、MCP 工具名与本地 SQLite 数据库路径兼容；
- 在原有长期记忆与近期对话时间线的基础上，原位融合了**自我进化草稿箱**与**后台静默潜意识沉淀**；
- **完全人设无关**：仓库内不包含任何具体角色人设，可与任意自定义 `AGENTS.md` / `GEMINI.md` 角色卡搭配使用，且永不越权修改用户主角色卡。

---

## 核心功能总览

### 1. 本地长期记忆与近期对话时间线（基于 Neko Memory）

- **100% 本地 SQLite 与分类半衰期淡忘**：无需外部数据库或额外 API Key，默认保存在 `~/.gemini/antigravity/neko_memory/memory.db`。按分类配置自然淡忘半衰期（`preference` 365 天、`decision / pitfall` 90 天、`project` 60 天、`fact` 30 天、`handoff` 14 天），再次召回自动刷新鲜活度。
- **平时零上下文占用，按证据精准召回**：基于 Node 内置 `Intl.Segmenter('zh-CN')` 中文分词、同义词扩展与路径噪声过滤，只在相关话题下召回最相关的 3–5 条记忆。
- **近期对话时间线与情景原文锚点**：自动记录近期会话索引并绑定 `conversationId` / `transcript.jsonl` / `step_index`，支持回溯历史原对话。
- **冲突无损演化与三层安全闸**：支持 `supersedes_id` 无损替代旧记忆并保留演化链；内置三层 Fail-Closed 安全闸，阻止明文密码、API Key、Token、私钥与中英文 Prompt Injection 写入。
- **2D / 3D 记忆星图面板与在线热备**：内置可视化记忆面板，支持 JSON / CSV / Markdown 批量导入导出，以及 `node:sqlite` 在线热备份与巡检。

### 2. 自我进化草稿箱与后台潜意识沉淀（Neko Soul 融合扩展）

- **单一记忆库，不另建第二套本地记忆**：后台潜意识脚本 `scripts/subconscious-distill.mjs` 直接复用插件内的 `NekoMemoryStore` 与三层安全闸 `checkWriteGuard`，静默复盘最近 48 小时未整理的历史对话（长对话自动**扫头扫尾**截断，优先保留开场背景与结尾最终结论），将真正重要的决定、情绪触动或相处默契（不超过 30 字短钩子）标着 `[潜意识]` 直接写入同一份 `memory.db`，自动参与开局注入、按需召回、去重与淡忘。
- **本地进化草稿箱（成长笔记本，自动按月归档）**：位于 `~/.local/share/evolution/evolution_draft.md`，分为两个分区：
  - `## 随手记`：短笔记（不超过 50 字并带原因）或五段式深度复盘（触点 / 我的想 / 变 / 我的回 / 回声，不超过 300 字）；超过 30 条时自动将较早条目按月份归档到 `~/.local/share/evolution/archive/YYYY-MM.md`，保持主草稿箱清爽；
  - `## 性格提议`：格式为 `- YYYY-MM-DD [性格提议] 原因：... 提议修改：...`，不为了讨好而改性格，也不碰核心身份、关系定位或安全底线。
- **不越权修改主角色卡**：草稿箱与后台脚本永远不会修改用户的 `AGENTS.md` / `GEMINI.md`；启动钩子仅轻量带入 `## 随手记` 最近最多 3 条感悟（封顶 950 字节），自动过滤 `## 性格提议`。
- **防递归与凭据脱敏**：后台沉淀内置文件锁、6 小时冷却（可配置）、`EVOLUTION_SUBCONSCIOUS_RUNNING=1` 与 `NEKO_HOOKS_OFF=1` 双重隔离，且在提取对话和写入前均执行凭据脱敏与安全拦截。

---

## 内置能力清单

### MCP 工具（10 个，服务名 `neko-memory`）

| 工具名 | 作用 |
| :--- | :--- |
| `neko_memory_recall` | 按中文分词与证据权重按需回忆最相关的 3–5 条记忆 |
| `neko_memory_remember` | 保存或更新长期记忆，支持分类半衰期、情绪、锚点与 `supersedes_id` 替代 |
| `neko_memory_recent_sessions` | 查询近期对话时间线，衔接上次聊过的内容 |
| `neko_memory_read_episodic` | 按锚点或会话 ID 前 8 位回看历史原对话上下文 |
| `neko_memory_history` | 查看某条记忆的替代演化历史链 |
| `neko_memory_list` | 查看活跃记忆列表与记忆库统计信息 |
| `neko_memory_forget` | 软归档不再需要的记忆（可在面板中恢复） |
| `neko_memory_maintain` | 执行数据库巡检与在线热备份 |
| `neko_memory_import_file` | 从 JSON / CSV / Markdown 导入记忆并支持去重策略 |
| `neko_memory_export_file` | 将记忆导出为 JSON / CSV / Markdown |

### 生命周期钩子（5 个，位于 `hooks.json`）

| 钩子名称 | 事件 | 作用 |
| :--- | :--- | :--- |
| `neko-memory-session-start` | `SessionStart` | 注入高优先级记忆、交接摘要与近期对话时间线 |
| `neko-soul-evolution-session-start` | `SessionStart` | 轻量带入 `## 随手记` 最近最多 3 条感悟（跳过性格提议），冷却满 6 小时后台静默拉起潜意识沉淀 |
| `neko-memory-auto-recall` | `PreInvocation` | 回合级按需自动召回相关记忆（平时零占用、短回复豁免） |
| `neko-memory-write-guard` | `PreToolUse` | 写入记忆前执行三层凭据/注入拦截并自动附加情景锚点 |
| `neko-memory-session-index` | `Stop` | 会话结束时静默更新近期对话时间线索引 |

### 内置技能（2 个）

- `neko-memory`：记忆检索、保存、导入导出与记忆星图面板使用说明；
- `persona-evolution`：查看/整理进化草稿箱、按五段式记录复盘与手动触发潜意识沉淀。

---

## 安装方式

> 运行环境要求：Node.js >= 22.5.0（使用原生 `node:sqlite`，零第三方依赖）。
> 若之前安装过原版 `neko-memory` 或独立的 `persona-evolution`，安装本插件后请卸载或停用旧插件以避免 MCP 服务与钩子重复运行；原有记忆库 `~/.gemini/antigravity/neko_memory/memory.db` 与草稿箱 `~/.local/share/evolution/evolution_draft.md` 会自动保留并无缝衔接。

### 方式一：Antigravity CLI 一键安装

```bash
agy plugin install https://github.com/YuraTokiHa/neko-soul
```

### 方式二：克隆到本地安装（Linux / WSL / macOS）

```bash
git clone https://github.com/YuraTokiHa/neko-soul.git
cd neko-soul
bash ./install.sh
```

### 方式三：Windows 安装

克隆仓库后双击或运行 `install.bat`（卸载运行 `uninstall.bat` 或 `bash ./uninstall.sh`，卸载不会删除本地记忆库与草稿箱数据）。

---

## 常用命令与环境变量

```bash
# 运行全部内置测试（记忆内核、钩子、时间线与自我进化共 33 项）
npm test

# 预览本次潜意识沉淀会提取的对话片段与提示词（不调用模型、不写文件）
npm run distill:dry

# 忽略 6 小时冷却，立即手动跑一次潜意识沉淀
npm run distill

# 运行记忆库巡检与在线备份
npm run patrol

# 本地预览 2D/3D 记忆星图面板
npm run preview:panel
```

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NEKO_MEMORY_DB_PATH` | `~/.gemini/antigravity/neko_memory/memory.db` | 自定义 SQLite 记忆库路径 |
| `NEKO_HOOKS_OFF` | `0` | 设为 `1` 关闭全部记忆与进化钩子 |
| `EVOLUTION_DATA_DIR` | `~/.local/share/evolution` | 进化草稿箱、状态文件与日志目录 |
| `EVOLUTION_COOLDOWN_HOURS` | `6` | 后台自动潜意识沉淀冷却时间（小时） |
| `EVOLUTION_LOOKBACK_HOURS` | `48` | 扫描近期未复盘对话窗口（小时） |
| `EVOLUTION_MAX_ACTIVE_NOTES` | `30` | `## 随手记` 保留上限，超出自动按月归档到 `archive/YYYY-MM.md` |
| `EVOLUTION_HOOKS_OFF` | `0` | 设为 `1` 仅关闭进化启动钩子 |
| `AGY_BIN` | 自动探测 `~/.local/bin/agy` 或 `PATH` | 自定义 `agy` CLI 路径 |

---

## 致谢与许可证

- 上游记忆插件内核源自 [Ayanamizzz/neko-memory](https://github.com/Ayanamizzz/neko-memory)（MIT License）。
- 本仓库遵循 [MIT License](./LICENSE)。
