/*
 * sync-via-cli.js —— 用 trilium.exe（triliumnext-cli）把本地发布器代码同步为 Trilium 代码笔记
 * ------------------------------------------------------------
 * 前置：先完成 CLI 认证（二选一）：
 *   1) trilium.exe auth login --server https://你的域名
 *        → 交互输入 Trilium 登录密码，自动获取 ETAPI token 并保存到
 *          C:\Users\User\.config\triliumnext-cli\config.json
 *   2) 或直接写配置文件 / 用环境变量：
 *        config.json: { "serverUrl": "https://域名", "authToken": "<token>" }
 *        环境变量:    TRILIUM_URL / TRILIUM_TOKEN
 * 用法：
 *   node sync/sync-via-cli.js               # 同步
 *   TRILIUM_DRY=1 node sync/sync-via-cli.js # 只预览不写入
 * 可选环境变量：
 *   TRILIUM_BIN=路径    # trilium.exe 位置（默认 ../trilium.exe，即项目上级目录）
 *   TRILIUM_PARENT=标题  # 容器笔记标题（默认 Wenxin-publisher）
 *
 * 行为（幂等，可重复运行）：
 *   1. notes search 在 root 子树内按标题找容器「Wenxin-publisher」；不存在则 create（text 容器）。
 *   2. 每个本地文件：在容器子树内 search 匹配同标题笔记：
 *        - 不存在 → notes create（type=code, mime=对应类型, --file 上传）
 *        - 已存在 → get-content 对比，内容不一致才 set-content --file
 * 注：ETAPI 的 note 对象只返回 childNoteIds（无 children 详情），因此统一用
 *     search --ancestor <id> --fast-search 定位子笔记。
 */
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const TRILIUM_BIN = process.env.TRILIUM_BIN || path.join(__dirname, '..', '..', 'trilium.exe');
const PARENT_TITLE = process.env.TRILIUM_PARENT || 'Wenxin-publisher';
const DRY = process.env.TRILIUM_DRY === '1';

/* ---------------- 要同步的文件清单 ---------------- */
const FILES = [
  { file: 'publisher/publisher.js',      title: 'publisher.js',       type: 'code', mime: 'application/javascript;env=backend' },
  { file: 'publisher/check-config.js',   title: 'check-config.js',    type: 'code', mime: 'application/javascript' },
  { file: 'publisher/config.example.js', title: 'config.example.js',  type: 'code', mime: 'application/javascript' },
  { file: 'theme/Wenxin-Theme.ejs',      title: 'Wenxin-Theme.ejs',   type: 'code', mime: 'text/plain' },
];

/* 容器笔记说明（HTML，text 类型） */
const PARENT_HTML = `<h2>Wenxin-pages-publisher（方案 B：数据驱动）</h2>
<p>发布器代码笔记，源文件在本机 <code>F:\\download\\Tools\\wenxin-pages-publisher</code>，
用 <code>node sync/sync-via-cli.js</code> 同步。修改请回到本地改，再重新同步。</p>
<ul>
  <li><b>publisher.js</b> —— 核心发布器：读笔记树 → 渲染 Wenxin-Theme.ejs → 收集资源 → 推送 GitHub Pages。
      运行前先核对顶部常量（ROOT_NOTE_ID / TEMPLATE_NOTE_ID / OWNER / REPO / BRANCH / PAGES_BASE），
      并新建私密笔记存 GitHub fine-grained PAT，把其 noteId 填入 GITHUB_TOKEN_NOTE_ID。</li>
  <li><b>check-config.js</b> —— 配置自检：先运行确认根笔记/模板笔记 noteId 能解析。</li>
  <li><b>config.example.js</b> —— 配置样例，仅供对照。</li>
  <li><b>Wenxin-Theme.ejs</b> —— 渲染模板（与本地 theme/ 同步）。</li>
</ul>
<p>发布流程：先跑 check-config.js → 再跑 publisher.js。推完即可关闭 share。</p>`;

/* ---------------- trilium.exe 调用封装 ---------------- */
function cli(args, { raw = false } = {}) {
  const r = spawnSync(TRILIUM_BIN, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`无法执行 ${TRILIUM_BIN}: ${r.error.message}`);
  const out = r.stdout || '';
  if (r.status !== 0) {
    throw new Error(`trilium ${args.join(' ')} 失败(exit ${r.status}): ${(out || r.stderr || '').trim().slice(0, 400)}`);
  }
  if (raw) return out;
  const t = out.trim();
  try { return t ? JSON.parse(t) : null; } catch { return t; }
}

const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');

/* 在指定祖先子树内按标题精确查找（ETAPI note 无 children 详情，统一走 search） */
function findByTitleIn(title, ancestorId) {
  const resp = cli(['notes', 'search', title, '--ancestor', ancestorId, '--fast-search', '-f', 'json']);
  const results = resp && Array.isArray(resp.results) ? resp.results : [];
  return results.find((n) => n.title === title) || null;
}

/* ---------------- 主流程 ---------------- */
async function main() {
  console.log('Trilium CLI:', TRILIUM_BIN, DRY ? '（DRY 模式，不写入）' : '');

  // 0. 连接验证（未认证时这里报错并提示配置方式）
  let info;
  try {
    info = cli(['system', 'info']);
  } catch (e) {
    console.error('连接失败：', e.message);
    console.error('请先配置认证：');
    console.error('  trilium.exe auth login --server https://你的域名   （交互输入 Trilium 登录密码）');
    console.error('  或写 ~/.config/triliumnext-cli/config.json 的 serverUrl/authToken');
    process.exit(1);
  }
  console.log('连接 OK' + (info && info.appVersion ? `（Trilium ${info.appVersion}）` : ''));

  // 1. 查找 / 创建容器笔记
  let containerId = null;
  try {
    const hit = findByTitleIn(PARENT_TITLE, 'root');
    if (hit) containerId = hit.noteId;
  } catch { /* 搜索失败视为未找到 */ }
  if (!containerId) {
    console.log(`创建容器笔记「${PARENT_TITLE}」...`);
    if (DRY) { containerId = '(dry-run)'; }
    else {
      const created = cli(['notes', 'create', '--parent', 'root', '--title', PARENT_TITLE,
        '--type', 'text', '--content', PARENT_HTML, '-f', 'json']);
      containerId = created.note.noteId;
      console.log('  容器 noteId:', containerId);
    }
  } else {
    console.log(`容器笔记已存在: ${containerId} "${PARENT_TITLE}"`);
  }

  // 2. 逐个同步
  for (const spec of FILES) {
    const abs = path.join(__dirname, '..', spec.file);
    const content = norm(fs.readFileSync(abs, 'utf8'));

    let child = null;
    try { child = findByTitleIn(spec.title, containerId); } catch { /* 找不到则创建 */ }

    if (DRY) {
      // DRY 也要真的查一次（原先把查找放在 !DRY 分支里，导致 DRY 永远报「创建」）
      if (!child) { console.log(`  + ${spec.title} 不存在，正式运行会创建 (${content.length} B)`); continue; }
      const cur = norm(cli(['notes', 'get-content', child.noteId], { raw: true }));
      console.log(cur === content
        ? `  = ${spec.title} 无变化 (${child.noteId})`
        : `  ↑ ${spec.title} 有差异 (${child.noteId})  本地 ${content.length}B ≠ 远程 ${cur.length}B`);
      continue;
    }

    if (!child) {
      console.log(`  + 创建 ${spec.title} (${content.length} B)...`);
      const created = cli(['notes', 'create', '--parent', containerId, '--title', spec.title,
        '--type', spec.type, '--mime', spec.mime, '--file', abs, '-f', 'json']);
      console.log(`    → ${created.note.noteId}`);
      continue;
    }

    const current = norm(cli(['notes', 'get-content', child.noteId], { raw: true }));
    if (current === content) {
      console.log(`  = ${spec.title} 无变化 (${child.noteId})`);
    } else {
      cli(['notes', 'set-content', child.noteId, '--file', abs, '-f', 'json']);
      console.log(`  ↑ ${spec.title} 已更新 (${child.noteId})`);
    }
  }

  console.log('\n完成。容器笔记:', containerId);
}

main().then(() => process.exit(0)).catch((e) => { console.error('\n失败:', e.message); process.exit(1); });
