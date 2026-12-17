/*
 * local/tree-dump.js —— 只读导出 Trilium 发布树 + 结构体检
 * ------------------------------------------------------------
 * 用途：改完笔记树结构（移动 / 克隆 / 改标题 / 加标签）后，先跑它确认
 * 「发布器与模板认出来的结构」和你想的一致，再决定要不要同步/发布。
 *
 * 用法：
 *   node local/tree-dump.js              # 从容器 Wenxin-publisher 开始
 *   node local/tree-dump.js <noteId>     # 从指定笔记开始
 *   node local/tree-dump.js --full       # 打印完整标签/关系（默认截断）
 *
 * 只读：仅 notes get（元数据），不读正文、不写任何东西。
 */
'use strict';

const { cli, CONTAINER_ID } = require('./mock-trilium.js');
const path = require('path');

const args = process.argv.slice(2);
const FULL = args.includes('--full');
const startId = args.find((a) => !a.startsWith('--')) || CONTAINER_ID;

const metaCache = new Map();
function meta(id) {
  if (!metaCache.has(id)) metaCache.set(id, cli(['notes', 'get', id, '-f', 'json']) || {});
  return metaCache.get(id);
}
const labelsOf = (m, own) => (m.attributes || [])
  .filter((a) => a.type === 'label' && (!own || !a.name.startsWith('label:')))
  .map((a) => a.name + (a.value ? '=' + a.value : ''));
const relationsOf = (m) => (m.attributes || []).filter((a) => a.type === 'relation').map((a) => a.name + '→' + a.value);

const MAXLBL = 12;
function labelText(m, own) {
  const all = labelsOf(m, own);
  const shown = FULL ? all : all.slice(0, MAXLBL);
  return shown.join(' ') + (all.length > shown.length ? ` …+${all.length - shown.length}` : '');
}

const root = meta(startId);
console.log('起点:', root.title, startId, '（' + root.type + '/' + (root.mime || '') + '）\n');

/* ---------- 1. 树 ---------- */
const seen = new Set();
function walk(id, depth) {
  const m = meta(id);
  const isClone = seen.has(id);
  console.log('  '.repeat(depth) + '- [' + m.type + '] ' + m.title + '  (' + id + ')'
    + (isClone ? '  ← 克隆（同一笔记的第二个位置）' : ''));
  const lbl = labelText(m, depth > 0);
  if (lbl) console.log('  '.repeat(depth + 1) + '#' + lbl);
  const rel = relationsOf(m);
  if (rel.length) console.log('  '.repeat(depth + 1) + '@' + (FULL ? rel.join(' ') : rel.slice(0, 6).join(' ') + (rel.length > 6 ? ` …+${rel.length - 6}` : '')));
  if (isClone) return;
  seen.add(id);
  for (const c of (m.childNoteIds || [])) walk(c, depth + 1);
}
walk(startId, 0);

/* ---------- 2. 结构体检：发布器/模板会认成什么 ---------- */
const isHidden = (m) => (m.attributes || []).some((a) => a.type === 'label' && a.name === 'shareHiddenFromTree');
const hasLabel = (m, n) => (m.attributes || []).some((a) => a.type === 'label' && a.name === n);
const labelValue = (m, n) => { const a = (m.attributes || []).find((x) => x.type === 'label' && x.name === n); return a ? a.value : null; };

const kids = (root.childNoteIds || []).map(meta);
// 只有「会出现在侧栏导航里」的角色要求在内容根的直接子级（模板 navItems = 首页/分类/关于）
const roles = [['首页', 'isHome'], ['分类', 'isCategory'], ['关于', 'isAbout']];

// 模板只看「内容根的**直接子级**」（allChildren = subRoot.note.getVisibleChildNotes()）
console.log('\n── 结构体检 ─────────────────────────────────');
console.log('内容根直接子级（模板导航/角色只认这一层）:');
for (const k of kids) {
  console.log('  · ' + k.title + '  (' + k.noteId + ')'
    + (isHidden(k) ? '  [shareHiddenFromTree]' : '')
    + (k.childNoteIds && k.childNoteIds.length ? '  子级 ' + k.childNoteIds.length + ' 个' : ''));
}

const problems = [];

// 导航角色（首页/分类/关于）：模板只扫描内容根的直接子级，所以必须在这一层
for (const [name, label] of roles) {
  const hit = kids.find((k) => hasLabel(k, label)) || kids.find((k) => k.title === name);
  if (hit) {
    const via = hasLabel(hit, label) ? '#' + label : '标题兜底';
    console.log('  ✓ 「' + name + '」在直接子级：' + hit.title + ' (' + hit.noteId + ')  判定=' + via
      + '  alias=' + (labelValue(hit, 'shareAlias') || '(无)'));
    continue;
  }
  const anywhere = [...metaCache.values()].filter((m) => hasLabel(m, label) || m.title === name);
  if (anywhere.length) {
    console.log('  ✗ 「' + name + '」不在直接子级，只在子树里：'
      + anywhere.map((m) => m.title + '/' + m.noteId).join(', '));
    problems.push('「' + name + '」不是内容根的直接子级：模板导航与页面角色只认这一层（allChildren），'
      + '会导致侧栏导航项消失、pageType 落进 default。请把带 #' + label + ' 的那份克隆挂回容器直接子级。');
  } else {
    console.log('  ✗ 「' + name + '」整棵树里都没有（无 #' + label + '，也无同名标题）');
    problems.push('「' + name + '」缺失：模板认不出该页面角色。');
  }
}

// RSS 不需要在直接子级（导航只有 首页/分类/关于）：子树里有就能渲染成 /rss.xml
{
  const rss = [...metaCache.values()].filter((m) => hasLabel(m, 'isRSS') || m.title === 'RSS');
  const rssRoot = rss.filter((m) => hasLabel(m, 'isRSS'));
  if (!rss.length) {
    console.log('  ✗ 子树里没有 RSS 笔记（#isRSS 或无标题「RSS」的笔记）—— 不会生成 /rss.xml');
    problems.push('缺少 RSS 笔记：feed 不会被渲染。');
  } else {
    console.log(`  ✓ RSS 笔记：${rss.map((m) => m.title + '/' + m.noteId + (hasLabel(m, 'isRSS') ? '(#isRSS)' : '(按标题)')).join(', ')}  → /rss.xml（不需要在直接子级）`);
    if (rssRoot.length > 1) problems.push(`有 ${rssRoot.length} 个带 #isRSS 的笔记，发布器会取第一个，建议只留一个。`);
  }
  const rssLink = labelValue(root, 'RSSLink');
  if (!rssLink || !/^https?:\/\//i.test(rssLink)) {
    problems.push('#RSSLink 缺失或不是绝对地址（当前 ' + JSON.stringify(rssLink) + '）：feed 的 atom:link self 会退回「基址 + 别名」，建议填 https://<域名>/rss.xml。');
  } else {
    console.log(`  ✓ #RSSLink = ${rssLink}`);
  }
}

// 同一路径的重复页面（克隆笔记 / 重复 shareAlias 会争同一个 /<alias>/index.html）
{
  const byPath = new Map();
  for (const m of metaCache.values()) {
    if (isHidden(m) || hasLabel(m, 'date')) continue;
    const alias = labelValue(m, 'shareAlias');
    if (!alias) continue;
    if (!byPath.has(alias)) byPath.set(alias, []);
    byPath.get(alias).push(m);
  }
  const dup = [...byPath.entries()].filter(([, arr]) => new Set(arr.map((m) => m.noteId)).size > 1);
  for (const [alias, arr] of dup) {
    const direct = arr.filter((m) => (root.childNoteIds || []).includes(m.noteId));
    const winner = direct[0] || arr[0];
    // 子树相同（彼此是克隆）→ 出哪一份都一样，只是省掉重复渲染
    const keys = arr.map((m) => (m.childNoteIds || []).join(','));
    const sameTree = keys.every((k) => k === keys[0]);
    console.log('  ' + (sameTree ? '·' : '⚠') + ` 多个笔记共用 #shareAlias=${alias}：`
      + arr.map((m) => m.title + '/' + m.noteId).join(', ')
      + `（只出一次页面，胜出 = ${winner.title}/${winner.noteId}）；`
      + (sameTree ? '子树相同（互为克隆）→ 无影响' : '子树不同 → 会丢内容，需给其中一个改别名'));
    if (!sameTree) {
      problems.push('重复 shareAlias=' + alias + ' 且子树不同：只会保留一份页面，另一份内容进不了站点，需改别名。');
    }
  }
}

// 文章分布：首页展示的是「全站文章 - 关于子树」，与文章挂在哪一层无关，这里只做提示
const articles = [];
(function collect(id) {
  const m = meta(id);
  for (const c of (m.childNoteIds || [])) {
    const cm = meta(c);
    if (isHidden(cm)) continue;
    if (hasLabel(cm, 'date')) articles.push(cm);
    collect(c);
  }
})(startId);
const uniqArticles = [...new Map(articles.map((m) => [m.noteId, m])).values()];
console.log(`  文章（#date，去重）：${uniqArticles.length} 篇`);
const aliasless = uniqArticles.filter((m) => !labelValue(m, 'shareAlias'));
console.log(`  其中无 #shareAlias（用 noteId 作路径）：${aliasless.length} 篇`);

// 首页文章数（= 全站文章 - 关于子树），用于判断「首页会不会只剩 1 篇」
console.log('\n── 结论 ─────────────────────────────────────');
if (!problems.length) {
  console.log('结构 OK：可以直接走同步 + 发布。');
} else {
  console.log('结构有 ' + problems.length + ' 处会影响渲染：');
  for (const p of problems) console.log('  ! ' + p);
  console.log('\n修复后再发布（否则线上会出现导航缺失 / 版式退化）。');
  process.exitCode = 1;
}
