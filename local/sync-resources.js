/*
 * local/sync-resources.js —— 把本地 theme 资源强制同步到 Trilium 主题子树
 * ------------------------------------------------------------
 * 背景：Trilium server 在某些路径下会把 text/css mime 的代码笔记内容保存为
 *       HTML（换行替换为 </p>、引号转 &quot;），导致 publisher.js 推到 GitHub
 *       的 CSS 文件被浏览器解析失败——典型表现是 sidebar 缺少 min-height/grid
 *       等关键规则，渲染塌成一坨。本脚本绕过该问题：每次发布前把本地 theme/
 *       的 CSS/JS 资源文件原样 set-content 到主题子树对应笔记，保证 Trilium
 *       内容永远是干净 source of truth 的副本。
 *
 * 与 sync-via-cli.js 区别：sync-via-cli.js 只同步 publisher.js / check-config.js
 *   / config.example.js / Wenxin-Theme.ejs 四个文件，不动 CSS/JS。
 *   只更新 Trilium 中已存在的资源笔记（按 title 索引），不创建缺失笔记。
 *   本脚本专注「已存在但内容损坏」的资源笔记的强制覆写。
 *
 * 用法：
 *   node local/sync-resources.js                  # 同步到 Trilium 主题子树
 *   DRY=1 node local/sync-resources.js            # 只列出差异，不写入
 *
 * 主题树结构（08-31 拍平后）：
 *   Wenxin-publisher（TqVNTqpW78oI）
 *   └─ Wenxin-Theme（pDsgW7E5KmiK，#shareHiddenFromTree）
 *      ├─ css（DpRhbOF2jF6L）              ← 21 个 .css 笔记的父
 *      ├─ js                              ← 9 个 .js 笔记的父
 *      ├─ katex                           ← katex 自托管笔记
 *      └─ Wenxin-Theme.ejs（8iWgg6amUrwm）
 *
 * 脚本逻辑：BFS 遍历整个 Wenxin-Theme 子树，建立 title → noteId 索引
 *          （同 title 取首个命中；克隆笔记会优先选路径最浅的），按 title 匹配资源。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', '..', 'trilium.exe');
const THEME_DIR = path.join(__dirname, '..', 'theme');
const THEME_PARENT_TITLE = 'Wenxin-Theme';
const DRY = process.env.DRY === '1';

function cli(args, { raw = false } = {}) {
  const r = spawnSync(CLI, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error('CLI 错误: ' + r.error.message);
  if (r.status !== 0) throw new Error('trilium ' + args.join(' ') + ' 失败(exit ' + r.status + '): ' + (r.stdout + r.stderr).slice(0, 400));
  // raw=true 用于读 raw 文本（get-content），保留末尾换行；其它命令照旧 trim
  const out = raw ? r.stdout : r.stdout.trim();
  try { return out ? JSON.parse(out) : null; } catch { return out; }
}

/* ---------- 资源清单 ---------- */
function listResources() {
  const cssTop = fs.readdirSync(path.join(THEME_DIR, 'css'))
    .filter((f) => f.endsWith('.css'));
  const cssPages = fs.readdirSync(path.join(THEME_DIR, 'css', 'pages'))
    .filter((f) => f.endsWith('.css')).map((f) => 'pages/' + f);
  const cssFiles = cssTop.concat(cssPages);
  const jsFiles = fs.readdirSync(path.join(THEME_DIR, 'js'))
    .filter((f) => f.endsWith('.js'));

  const resources = [];
  for (const f of cssFiles) resources.push({
    title: path.basename(f),
    file: path.join('css', f),
    mime: 'text/css',
  });
  for (const f of jsFiles) resources.push({
    title: f,
    file: path.join('js', f),
    mime: 'application/javascript',
  });
  // 特殊单值资源
  resources.push(
    { title: 'favicon.svg',         file: 'favicon.svg',                                mime: 'image/svg+xml' },
    { title: 'katex.min.css',       file: path.join('katex', 'katex.min.css'),         mime: 'text/css' },
    { title: 'katex auto-render',   file: path.join('katex', 'auto-render.min.js'),    mime: 'application/javascript' },
    { title: 'prism.css',           file: 'css/prism.css',                              mime: 'text/css' },
    { title: 'prism.js',            file: 'js/prism.js',                                mime: 'application/javascript' },
    { title: 'mathjax.js',          file: 'js/mathjax.js',                              mime: 'application/javascript' },
    { title: 'twikoo.js',           file: 'js/twikoo.js',                               mime: 'application/javascript' },
    { title: 'katex.min.js',        file: path.join('katex', 'katex.min.js'),          mime: 'application/javascript' },
  );
  return resources;
}

/* ---------- BFS 遍历主题子树建 title → noteId 索引 ---------- */
function buildTitleIndex(rootId) {
  const seen = new Set([rootId]);
  const queue = [rootId];
  const titleIndex = {};
  let total = 0;
  while (queue.length) {
    const id = queue.shift();
    const m = cli(['notes', 'get', id, '-f', 'json']);
    total++;
    if (m.title && id !== rootId && !titleIndex[m.title]) titleIndex[m.title] = m.noteId;
    for (const cid of m.childNoteIds || []) {
      if (!seen.has(cid)) { seen.add(cid); queue.push(cid); }
    }
  }
  return { titleIndex, total };
}

async function main() {
  console.log('主题目录:', THEME_DIR);
  console.log('模式:', DRY ? 'DRY（不写入）' : 'LIVE');
  console.log();

  // 1. 定位主题父笔记
  const hits = cli(['notes', 'search', THEME_PARENT_TITLE, '-f', 'json']);
  const candidates = (hits.results || []).filter((n) => n.title === THEME_PARENT_TITLE && n.type === 'text');
  if (!candidates.length) throw new Error('找不到主题父笔记「' + THEME_PARENT_TITLE + '」，请确认 Trilium 中 Wenxin-Theme 节点存在');
  const themeParent = candidates[0];
  console.log('主题父笔记:', themeParent.noteId, '·', themeParent.title);

  // 2. BFS 遍历
  const { titleIndex, total } = buildTitleIndex(themeParent.noteId);
  console.log('遍历到笔记总数:', total, '\n');

  // 3. 同步
  let updated = 0, matched = 0, missing = 0;
  for (const r of listResources()) {
    const abs = path.join(THEME_DIR, r.file);
    if (!fs.existsSync(abs)) { console.log('  - 跳过（本地不存在）:', r.file); continue; }

    const noteId = titleIndex[r.title];
    if (!noteId) { console.log('  ? 笔记不存在，跳过:', r.title, '（Trilium Wenxin-Theme 子树中缺少该资源笔记）'); missing++; continue; }

    const buf = fs.readFileSync(abs);
    const localContent = buf.toString('utf8');
    let remoteContent;
    try {
      // raw=true 保留末尾换行，避免每次都被误判为差异
      remoteContent = String(cli(['notes', 'get-content', noteId], { raw: true }) || '');
    } catch (e) {
      console.log('  ! get-content 失败:', r.title, '·', e.message); continue;
    }

    if (remoteContent === localContent) {
      matched++;
    } else {
      const preview = remoteContent.slice(0, 50).replace(/\n/g, '⏎');
      console.log('  ↑', r.title, `本地 ${localContent.length}B ≠ 远程 ${remoteContent.length}B（远: "${preview}…"）`);
      if (!DRY) {
        cli(['notes', 'set-content', noteId, '--file', abs, '-f', 'json']);
        updated++;
      }
    }
  }

  console.log('\n汇总：已对齐', matched, '· 修复', updated, '· 缺笔记', missing);
  if (DRY) console.log('\n（DRY 模式，未实际写入）');
  else if (updated > 0) console.log('\n提示：重新跑 node local/mock-publish.js 把干净资源推到 GitHub');
}

main().then(() => process.exit(0)).catch((e) => { console.error('\n失败:', e.message); process.exit(1); });