/*
 * Wenxin 发布 · 配置自检（代码笔记）
 * ------------------------------------------------------------
 * 在跑 publisher 之前先跑这个，确认发布链路的关键节点都能解析：
 *   1. Wenxin-publisher 容器（沿父链向上）
 *   2. 站点内容根（isSiteRoot 标签 或 标题「站点」；拍平结构下 = 容器本身）
 *   3. 模板笔记 Wenxin-Theme.ejs（TEMPLATE_NOTE_ID）
 *   4. 页面角色（首页/分类/关于/RSS）：标签优先、标题兜底 —— 与模板、publisher 同一套规则
 *   5. 站点属性：#siteName（站名/og:site_name）、#RSSLink（RSS/OG 的绝对地址来源）、
 *      #rssTimezone / #authorEmail（可选，影响 feed 时间与署名）
 *   6. 资源关系（shareCss / shareJs …）与「隐藏子树」标记（publisher / Wenxin-Theme）
 *   7. 内容概览：可见树里的文章数、非文章页数
 * 纯只读，无副作用。
 */
'use strict';

const ROOT_NOTE_ID = '';                  // 与 publisher.js 保持一致：留空则自动定位内容根
const TEMPLATE_NOTE_ID = '8iWgg6amUrwm';  // Wenxin-Theme.ejs 笔记（容器 Wenxin-Theme 组内，sync 脚本维护）
const CONTAINER_TITLE = 'Wenxin-publisher';
const SITE_ROOT_TITLE = '站点';
const SITE_ROOT_LABEL = 'isSiteRoot';

function findContainer() {
  return (async () => {
    // 后端 API 没有 getCurrentNote()（前端专有）：用 api.currentNote / api.startNote
    let cur = (api.getCurrentNote ? api.getCurrentNote() : (api.currentNote || api.startNote || null)), seen = new Set();
    while (cur) {
      if (seen.has(cur.noteId)) break;
      seen.add(cur.noteId);
      if (cur.title === CONTAINER_TITLE) return cur;
      const parents = await cur.getParentNotes();
      cur = parents[0] || null;
    }
    return null;
  })();
}

async function check() {
  const lines = [];
  const container = await findContainer().catch(() => null);
  if (container) lines.push('OK   容器: ' + container.title + '  (' + container.noteId + ')');
  else lines.push('FAIL 未找到容器 ' + CONTAINER_TITLE + '（当前笔记需在它下面）');

  /* ---- 内容根 ---- */
  let root = null;
  try {
    if (ROOT_NOTE_ID) {
      root = await api.getNote(ROOT_NOTE_ID);
      lines.push('OK   内容根(直指): ' + root.title + '  (' + ROOT_NOTE_ID + ')');
    } else if (container) {
      const kids = await container.getChildNotes();
      root = kids.find((k) => k.hasLabel && k.hasLabel(SITE_ROOT_LABEL))
          || kids.find((k) => k.title === SITE_ROOT_TITLE);
      if (!root) {
        const titles = kids.map((k) => k.title);
        if (titles.includes('首页') || titles.includes('分类') || titles.includes('关于')) {
          root = container;
          lines.push('OK   内容根: 拍平结构 → 容器本身即内容根');
        }
      }
      if (root && root !== container) {
        lines.push('OK   内容根: ' + root.title + '  (' + root.noteId + ')  [isSiteRoot=' + (root.hasLabel && root.hasLabel(SITE_ROOT_LABEL)) + ']');
      } else if (!root) {
        lines.push('FAIL 未找到内容根：容器下需有「' + SITE_ROOT_TITLE + '」或带 ' + SITE_ROOT_LABEL + ' 标签的笔记，或把 首页/分类/关于 直接放在容器下');
      }
    }
  } catch (e) { lines.push('FAIL 内容根: ' + e.message); }

  /* ---- 页面角色（标签优先 / 标题兜底，与模板 + publisher 同规则） ---- */
  const kids = (root && root.getChildNotes) ? await root.getChildNotes() : [];
  const roleNote = (label, title) => kids.find((k) => k.hasLabel && k.hasLabel(label))
    || kids.find((k) => k.title === title);
  const roles = [
    ['首页', 'isHome', roleNote('isHome', '首页')],
    ['分类', 'isCategory', roleNote('isCategory', '分类')],
    ['关于', 'isAbout', roleNote('isAbout', '关于')],
  ];
  for (const [name, label, n] of roles) {
    if (!n) { lines.push('FAIL 页面角色「' + name + '」：容器下没有 #' + label + ' 标签、也没有同名标题的笔记'); continue; }
    const via = (n.hasLabel && n.hasLabel(label)) ? '#' + label : '标题兜底';
    const alias = n.getLabelValue ? (n.getLabelValue('shareAlias') || '') : '';
    lines.push('OK   页面角色「' + name + '」→ ' + n.title + '  (' + n.noteId + ')  判定=' + via
      + '  shareAlias=' + (alias || '(无，用 noteId 当路径)'));
    if (!alias) lines.push('      ⚠ 建议给「' + name + '」加 #shareAlias=' + (name === '首页' ? 'home' : name === '分类' ? 'category' : 'about') + '，路径更干净');
  }
  // RSS 笔记：可以挂在「关于」子树下，不要求是容器的直接子级
  let rssNote = null;
  (function findRss(n, depth) {
    if (rssNote || depth > 3) return;
    for (const c of (n.getChildNotes ? n.getChildNotes() : [])) {
      if (c.hasLabel && c.hasLabel('isRSS')) rssNote = c;
      else if (c.title === 'RSS') rssNote = c;
      if (!rssNote) findRss(c, depth + 1);
    }
  })(root || container, 0);
  lines.push(rssNote
    ? 'OK   RSS 笔记: ' + rssNote.title + '  (' + rssNote.noteId + ')  → 发布为 /rss.xml（不生成页面页）'
    : 'FAIL 未找到 RSS 笔记（#isRSS 标签或标题「RSS」）');

  /* ---- 模板 ---- */
  try {
    const tpl = await api.getNote(TEMPLATE_NOTE_ID);
    const c = await tpl.getContent();
    lines.push('OK   模板笔记: ' + tpl.title + '  (' + TEMPLATE_NOTE_ID + ')  内容长度 ' + c.length);
  } catch (e) { lines.push('FAIL 模板笔记 ' + TEMPLATE_NOTE_ID + ': ' + e.message); }

  /* ---- 站点属性 ---- */
  const site = root || container;
  if (site) {
    const g = (k) => String((site.getLabelValue && site.getLabelValue(k)) || '').trim();
    const siteName = g('siteName');
    lines.push((siteName ? 'OK   ' : 'WARN ') + '#siteName = ' + (siteName || '(空 → 回退用笔记标题当站名，容器标题是 Wenxin-publisher)'));
    const rssLink = g('RSSLink');
    const abs = /^https?:\/\//i.test(rssLink);
    lines.push((abs ? 'OK   ' : 'WARN ') + '#RSSLink = ' + (rssLink || '(空)')
      + (abs ? '  → RSS/OG 用它推导站点绝对基址' : '  → 建议填 https://<域名>/rss.xml（否则卡片/feed 只能用相对地址）'));
    lines.push('     #rssTimezone = ' + (g('rssTimezone') || '(空 → 默认 +0800 东八区)'));
    lines.push('     #authorEmail = ' + (g('authorEmail') || '(空 → feed 不发 <author>，署名只走 dc:creator)'));
  }

  /* ---- 资源关系 + 隐藏子树 ---- */
  if (container) {
    const relCount = (rn) => (container.getRelations ? container.getRelations(rn).length : 0);
    lines.push('OK   资源关系: shareCss=' + relCount('shareCss') + '  shareJs=' + relCount('shareJs')
      + '  shareFavicon=' + relCount('shareFavicon') + '  katexCSS=' + relCount('katexCSS')
      + '  prismCSS=' + relCount('prismCSS') + '  mathjax=' + relCount('mathjax'));
    for (const t of ['publisher', 'Wenxin-Theme']) {
      const n = kids.find((k) => k.title === t);
      if (!n) continue;
      const hidden = n.hasLabel && n.hasLabel('shareHiddenFromTree');
      lines.push((hidden ? 'OK   ' : 'FAIL ') + '「' + t + '」' + (hidden ? ' 已标 #shareHiddenFromTree（整棵子树不出页面）' : ' 缺 #shareHiddenFromTree → 代码/资源会被当成页面发布！'));
    }
  }

  /* ---- 内容概览（沿可见树走一遍，与 publisher.js 的选页规则一致） ---- */
  if (root || container) {
    const articles = [], pages = [];
    (function walk(n) {
      for (const c of (n.getChildNotes ? n.getChildNotes() : [])) {
        if (c.hasLabel && c.hasLabel('shareHiddenFromTree')) continue;
        if (c.hasLabel && c.hasLabel('date')) articles.push(c); else pages.push(c);
        walk(c);
      }
    })(root || container);
    const uniq = (list) => { const s = new Set(); return list.filter((n) => !s.has(n.noteId) && s.add(n.noteId)); };
    lines.push('     可见树：文章 ' + uniq(articles).length + ' 篇（含 #date）｜非文章页 ' + uniq(pages).length + ' 个');
    const noDate = uniq(pages).filter((n) => !(n.hasLabel && n.hasLabel('shareAlias')) && n.type === 'text');
    if (noDate.length) {
      lines.push('     ℹ 以下非文章笔记没有 #shareAlias，页面路径会用 noteId（不影响功能）：');
      for (const n of noDate.slice(0, 8)) lines.push('       - ' + n.title + '  (' + n.noteId + ')');
      if (noDate.length > 8) lines.push('       … 其余 ' + (noDate.length - 8) + ' 个');
    }
  }

  return lines.join('\n');
}

if (typeof api !== 'undefined' && typeof api.getNote === 'function') {
  (async () => {
    try {
      const o = await check();
      if (typeof log !== 'undefined') log(o); else console.log(o);
    } catch (e) {
      if (typeof log !== 'undefined') log(e.stack || String(e)); else console.error(e);
    }
  })();
}
module.exports = { check };
