/*
 * local/mock-trilium.js —— 用 trilium.exe（ETAPI）把 server 上的真实笔记树
 * mock 成 Trilium 后端 note API，供本地脚本复用（preview-build / mock-publish）。
 * ------------------------------------------------------------
 * 为什么需要它：发布链路里最容易出错的是「真实树 → 模板渲染」这一段。本模块让本地
 * 脚本能拿到与 Trilium 后端同形状的 note 对象（含 own 标签优先 + 可继承标签解析、
 * 同步 getChildNotes），从而在不进 Trilium 的情况下验证构建。
 *
 * 只读：仅调用 notes get / notes get-content。
 */
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const CLI = process.env.TRILIUM_BIN || path.join(__dirname, '..', '..', 'trilium.exe');
const CONTAINER_ID = process.env.CONTAINER_ID || 'TqVNTqpW78oI';   // Wenxin-publisher
const PUBLISHER_ID = process.env.PUBLISHER_ID || 'ynwPc3X8VeR5';   // publisher.js 代码笔记

/* raw=true 用于 get-content：保留原始字节/末尾换行，且绝不做 JSON.parse
 * （mindMap/JSON 笔记正文本身就是合法 JSON，parse 成对象后 String() 会变 [object Object]） */
function cli(args, { raw = false } = {}) {
  const r = spawnSync(CLI, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new Error('无法执行 ' + CLI + ': ' + r.error.message);
  if (r.status !== 0) throw new Error('CLI 失败: ' + ((r.stderr || '') + (r.stdout || '')).slice(0, 300));
  if (raw) return r.stdout;
  const out = r.stdout.trim();
  try { return out ? JSON.parse(out) : null; } catch { return out; }
}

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

/* 构造 Trilium 后端 note API：own 标签优先，其次祖先链上 isInheritable 的标签 */
function makeNoteApi(id, ancestors) {
  const m = fetchMeta(id);
  const ownLabels = m.labels;
  const inheritedLabels = [];
  for (const c of (ancestors || [])) for (const l of c.labels) if (l.isInheritable) inheritedLabels.push(l);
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
      if (api._content === undefined) api._content = String(cli(['notes', 'get-content', m.noteId], { raw: true }) || '');
      return api._content;
    },
    // 真实 Trilium 后端 getChildNotes 是同步返回数组（mock 保持一致）
    getChildNotes: () => m.childNoteIds.map((cid) => makeNoteApi(cid, (ancestors || []).concat([{ title: m.title, labels: m.labels }]))),
    getParentNotes: () => api._parents || [],
  };
  return api;
}

/* 组装一个尽量贴近 Trilium 运行时的全局 api（getNote / getCurrentNote） */
function makeGlobalApi(opts) {
  const o = opts || {};
  const containerId = o.containerId || CONTAINER_ID;
  const publisherId = o.publisherId || PUBLISHER_ID;
  const container = makeNoteApi(containerId, []);
  const pubNote = makeNoteApi(publisherId, []);
  pubNote._parents = [container];
  return {
    container,
    pubNote,
    api: {
      getNote: (id) => {
        const a = makeNoteApi(id, []);
        a._parents = [container];
        return a;
      },
      getCurrentNote: () => pubNote,
    },
  };
}

/* 资源读取器：与 publisher.js 的 getAsset 同形状 */
function makeGetAsset() {
  return async (id) => {
    const n = await makeNoteApi(id, []);
    return { content: await n.getContent(), mime: n.mime || 'application/octet-stream' };
  };
}

module.exports = { cli, fetchMeta, makeNoteApi, makeGlobalApi, makeGetAsset, CLI, CONTAINER_ID, PUBLISHER_ID };
