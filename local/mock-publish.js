/*
 * local/mock-publish.js —— 本地模拟 Trilium 后端环境，跑完整发布构建（不推送）
 * ------------------------------------------------------------
 * 用 trilium.exe（ETAPI）拉取 server 上的真实笔记树，mock 出 Trilium 后端 note API，
 * 然后 require('../publisher/publisher.js') 自动触发 publish()：
 *   - token 未配置 → 走测试模式，只构建不推送，输出完整构建报告
 *   - 用于复现「运行没反应」问题，验证 locateSiteRoot / 模板渲染 / 资源收集链路
 *
 * 用法：node local/mock-publish.js
 */
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'trilium.exe');
const CONTAINER_ID = 'TqVNTqpW78oI';   // Wenxin-publisher
const PUBLISHER_ID = 'ynwPc3X8VeR5';   // publisher.js 代码笔记

function cli(args, { raw = false } = {}) {
  const r = spawnSync(CLI, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('CLI 失败: ' + ((r.stderr || '') + (r.stdout || '')).slice(0, 300));
  // raw=true 用于 get-content（保留末尾换行，避免发布产物末尾缺一个 \n）
  // 注意：get-content 返回原始内容，绝不能 JSON.parse——Trilium 的 mindMap/JSON
  // 笔记正文本身是合法 JSON，parse 成对象后 String() 会变成 [object Object]
  if (raw) return r.stdout;
  const out = r.stdout.trim();
  try { return out ? JSON.parse(out) : null; } catch { return out; }
}

/* ---------- 拉取笔记元数据（含属性、子笔记）与内容 ---------- */
const metaCache = new Map();
function fetchMeta(id) {
  if (metaCache.has(id)) return metaCache.get(id);
  const meta = cli(['notes', 'get', id, '-f', 'json']) || {};
  const attrs = meta.attributes || [];
  const note = {
    noteId: meta.noteId, title: meta.title, type: meta.type, mime: meta.mime,
    dateCreated: meta.dateCreated, shareId: meta.shareId || meta.noteId,
    childNoteIds: meta.childNoteIds || [],
    labels: attrs.filter((a) => a.type === 'label').map((a) => ({ name: a.name, value: a.value, isInheritable: a.isInheritable })),
    relations: attrs.filter((a) => a.type === 'relation').map((a) => ({ name: a.name, value: a.value })),
  };
  metaCache.set(id, note);
  return note;
}

/* ---------- 构造 Trilium 后端 note API（含继承标签解析） ---------- */
function makeNoteApi(id, ancestors) {
  const m = fetchMeta(id);
  // 真实 Trilium 语义：own 标签优先，其次祖先链上 isInheritable 的标签
  const ownLabels = m.labels;
  const inheritedLabels = [];
  for (const c of ancestors) for (const l of c.labels) if (l.isInheritable) inheritedLabels.push(l);
  const findLabel = (name) => {
    const own = ownLabels.filter((l) => l.name === name);
    if (own.length) return own;
    return inheritedLabels.filter((l) => l.name === name);
  };
  const api = {
    noteId: m.noteId,
    title: m.title,
    type: m.type,
    mime: m.mime,
    shareId: m.shareId,
    dateCreated: m.dateCreated,
    isProtected: false,
    hasLabel: (n) => findLabel(n).length > 0,
    getLabelValue: (n) => { const f = findLabel(n); return f.length ? f[0].value : null; },
    getLabels: (n) => findLabel(n).map((l) => ({ value: l.value })),
    getRelations: (n) => m.relations.filter((r) => r.name === n).map((r) => ({ value: r.value })),
    getContent: async () => {
      if (!api._content) api._content = String(cli(['notes', 'get-content', m.noteId], { raw: true }) || '');
      return api._content;
    },
    // 真实 Trilium 后端 getChildNotes 是同步返回数组（mock 保持一致；publisher 内部会 await）
    getChildNotes: () => m.childNoteIds.map((cid) => makeNoteApi(cid, ancestors.concat([{ title: m.title, labels: m.labels }]))),
    getParentNotes: () => api._parents || [],
  };
  return api;
}

/* ---------- 组装全局 api 并触发 publisher.js ---------- */
async function main() {
  console.log('== 本地 mock 发布验证（数据来自 server 真实树） ==\n');

  // 0. 先把本地 theme 资源强制同步到 Trilium 主题子树（防 CSS/JS 服务端内容损坏）
  //    见 local/sync-resources.js —— 解决 text/css 笔记被服务端 HTML 化污染问题
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'sync-resources.js')], { encoding: 'utf8', stdio: 'inherit' });
    if (r.status !== 0) throw new Error('sync-resources exit ' + r.status);
  } catch (e) {
    throw new Error('预同步资源失败：' + e.message);
  }
  console.log();

  // 1. mock 树（Trilium ETAPI 拉取真实内容）
  const container = makeNoteApi(CONTAINER_ID, []);
  const pubNote = makeNoteApi(PUBLISHER_ID, []);
  pubNote._parents = [container];

  global.api = {
    getNote: (id) => {
      const a = makeNoteApi(id, []);
      a._parents = [container]; // 树内笔记父链都给容器（简化，足够 locateSiteRoot 使用）
      return a;
    },
    getCurrentNote: () => pubNote,
  };

  // 调试：统计 mock 树（在触发 publisher 前）
  const allNotes = [];
  (function walkNotes(n) {
    allNotes.push(n);
    for (const c of n.getChildNotes()) walkNotes(c);
  })(global.api.getNote(CONTAINER_ID));
  console.log('mock 树笔记数:', allNotes.length);
  console.log('含 date 标签:', allNotes.filter((n) => n.hasLabel('date')).length);
  console.log('标题为分类:', allNotes.filter((n) => n.title === '分类').length);
  console.log('标题为首页/关于:', allNotes.filter((n) => ['首页', '关于'].includes(n.title)).map((n) => n.title));

  try {
    const mod = require('../publisher/publisher.js');
    if (!mod.publish) console.log('publisher.js 未导出 publish（守卫未触发？）');
  } catch (e) {
    console.log('\n== 运行失败 ==\n' + (e.stack || String(e)));
    process.exit(1);
  }
}

main();
