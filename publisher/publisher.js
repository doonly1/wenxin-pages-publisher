/*
 * Wenxin → GitHub Pages 发布器（方案 B，数据驱动）
 * ------------------------------------------------------------
 * 这是一个「自包含」的 Trilium 后端代码笔记内容：
 *   - 直接读 Trilium 笔记树（api.getNote / getChildNotes / labels / relations / getContent）
 *   - 用内联的精简 EJS 渲染器渲染 Wenxin-Theme.ejs
 *   - 递归收集 api/notes/<id>/download 资源并改写路径
 *   - 经 GitHub Git Database API 推送到 Pages 分支
 * 不依赖公开的 /share/ 分享层、不依赖 ejs 等第三方库。
 *
 * 在 Trilium 中：把本文件内容粘贴为一个「代码」笔记（JavaScript），
 * 配置下方常量后「运行笔记」即发布。本地可用 node local/test.js 验证渲染逻辑。
 */
'use strict';

/* ============================ 配置（在 Trilium 中填写） ============================ */
// 内容根（独立内容树，与 Wenxin-Notes 解耦）：
//   推荐留空 ROOT_NOTE_ID，自动在 Wenxin-publisher 容器下定位「站点」内容根
//   （带 isSiteRoot 标签优先，其次标题匹配 SITE_ROOT_TITLE）。
const ROOT_NOTE_ID = '';                   // 兼容旧方式：直接指定内容根 noteId（留空则自动定位）
const SITE_ROOT_TITLE = '站点';            // ★ 独立内容根标题（容器下查找）
const SITE_ROOT_LABEL = 'isSiteRoot';      // ★ 或带此标签的笔记（优先于标题）
const TEMPLATE_NOTE_ID = '8iWgg6amUrwm';   // Wenxin-Theme.ejs 笔记 noteId（容器 Wenxin-Theme 组内，sync 脚本维护）
const OWNER = 'doonly1';                   // GitHub 用户名 / 组织
const REPO = 'doonly1.github.io';          // 仓库名
const BRANCH = 'main';                     // 用户页仓库必须从默认分支 main 发布
const PAGES_BASE = 'https://doonly1.github.io'; // Pages 根地址（用户页根路径）
const OLD_DOMAIN = 'note.seaflowing.cn';   // 模板里硬编码的旧域名，会被替换为 PAGES_BASE

// 自定义域名（GitHub Pages）：留空 = 不启用（继续用 PAGES_BASE）。
// 非空时发布会自动做两件事：
//   1) 在仓库根写入 /CNAME —— 注意发布器是「整树重建」，手动放 / 在 Settings 里填的
//      CNAME 会被下次发布清掉，所以必须由发布器每次带上；
//   2) 页面内绝对链接基址改用 https://<CUSTOM_DOMAIN>。
// 填写示例：'note.seaflowing.cn'（不要带 https:// 与结尾 /）。
// 启用顺序：先在 DNS 处配好 CNAME/A 记录 → 填这里 → 发布一次（仓库出现 CNAME）
//          → 去仓库 Settings → Pages → Custom domain 填同一域名 → Save → 勾 Enforce HTTPS。
const CUSTOM_DOMAIN = 'pages.photonsea.cn';

// GitHub Token：三种方式按优先级解析——
//   1) GITHUB_TOKEN 直接填字符串
//   2) Wenxin-publisher 容器笔记的继承属性（label，如 githubToken=xxx，推荐）
//   3) GITHUB_TOKEN_NOTE_ID 指向存放 token 的私密笔记
const GITHUB_TOKEN = '';                   // 直接填 token 时用
const GITHUB_TOKEN_LABEL = 'githubToken';  // ★ Wenxin-publisher 笔记上的属性名（继承属性）
const PUBLISHER_CONTAINER_TITLE = 'Wenxin-publisher'; // 存放 token 的容器笔记标题（向上查找）
const GITHUB_TOKEN_NOTE_ID = '';           // 或填存放 token 的笔记 noteId（兜底）

// 字体走 CDN（jsDelivr）后，CSS 不再引用 api/notes/<id>/download，需显式打包这些字体文件
// （Trilium server 上的字体笔记 noteId，发布为 /assets/<id>.woff2 供 CDN 引用）
const FONT_NOTE_IDS = [
  'zpVGmdh3JoS8', 'zKUphTYygN7D', 'MyRLV8Ym4Zwm',
  '4Q8VVjJgURad', 'uGfDuwEqAKpc', 'H7vvAArYhvZL',
];

/* ============================ 精简 EJS 渲染器 ============================ */
function escapeHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&#39;')
    .replace(/"/g, '&#34;');
}

function ejsRender(template, locals) {
  // 归一化 Trilium 的空白控制标记:<%_ -> <%, -%> / _%> -> %>
  // 同时按 EJS 规范真正实现 trim 后续换行:_%> / -%> 后面紧跟 \r?\n 时吞掉该换行
  // (否则 RSS 等文档首行会出现前置空行,破坏 XML 声明必须在文件首字节的规则)
  const src = template
    .replace(/<%_/g, '<%')
    .replace(/[-_]%>\r?\n/g, '%>');

  const re = /<%([=|-]?)([\s\S]*?)%>/g;
  let lastIndex = 0;
  let m;
  let fnBody = '';
  while ((m = re.exec(src)) !== null) {
    const literal = src.slice(lastIndex, m.index);
    if (literal) fnBody += '__out += ' + JSON.stringify(literal) + ';\r\n';
    const kind = m[1];
    const code = m[2];
    if (kind === '=') fnBody += '__out += __esc(' + code + ');\r\n';
    else if (kind === '-') fnBody += '__out += (' + code + ');\r\n';
    else fnBody += code + '\r\n';
    lastIndex = re.lastIndex;
  }
  const tail = src.slice(lastIndex);
  if (tail) fnBody += '__out += ' + JSON.stringify(tail) + ';\r\n';

  // eslint-disable-next-line no-new-func
  const fn = new Function('locals', '__esc',
    'var __out = "";\r\nwith (locals) {\r\n' + fnBody + '\r\n}\r\nreturn __out;');
  return fn(locals, escapeHtml);
}

/* ============================ 工具 ============================ */
// 简易内容哈希（零依赖，Node/Trilium 后端脚本通用）：用于给 css/js 生成缓存版本号
function hashStr(s) {
  let h1 = 0xdeadbeef | 0, h2 = 0x41c6ce57 | 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extFromMime(mime) {
  const map = {
    'text/css': 'css',
    'application/javascript': 'js',
    'text/javascript': 'js',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'image/webp': 'webp',
    'font/woff': 'woff',
    'font/woff2': 'woff2',
    'font/ttf': 'ttf',
    'application/json': 'json',
    'text/plain': 'txt',
    'text/html': 'html',
  };
  return map[mime] || 'bin';
}

function isTextMime(mime) {
  return /^(text\/|application\/(javascript|json|xml)|image\/svg)/.test(mime || '');
}

async function collectNotes(api, out) {
  out.push(api);
  const kids = api.getChildNotes ? await api.getChildNotes() : [];
  for (const k of kids) await collectNotes(k, out);
}

/* ============================ 核心：构建站点 ============================ */
async function buildSite(opts) {
  const { rootApi, template, getAsset, pagesBase, oldDomain, customDomain, log } = opts;
  const logger = log || (() => {});
  const errors = [];

  // 1. 收集整棵树 + 预取正文
  const all = [];
  await collectNotes(rootApi, all);
  const contentMap = new Map();
  await Promise.all(all.map(async (a) => {
    try { contentMap.set(a.noteId, await a.getContent()); }
    catch (e) { contentMap.set(a.noteId, ''); errors.push('正文读取失败: ' + a.noteId); }
  }));

  // 把 Trilium note API 包成模板需要的接口（含 getVisibleChildNotes）
  function wrap(api) {
    const content = contentMap.get(api.noteId) || '';
    // shareId 即模板中的 URL 段：优先 shareAlias（与页面 basePath 规则一致）
    const shareAlias = (api.getLabelValue && api.getLabelValue('shareAlias')) || null;
    return {
      noteId: api.noteId,
      title: api.title,
      shareId: shareAlias || api.shareId || api.noteId,
      dateCreated: api.dateCreated,
      hasLabel: (n) => (api.hasLabel ? api.hasLabel(n) : !!api.getLabelValue(n)),
      getLabelValue: (n) => api.getLabelValue(n),
      getLabels: (n) => api.getLabels(n) || [],
      getRelations: (n) => api.getRelations(n) || [],
      getContent: () => content,
      getChildNotes: () => (api.getChildNotes ? api.getChildNotes() : []).map(wrap),
      getVisibleChildNotes: () =>
        (api.getChildNotes ? api.getChildNotes() : [])
          .filter((c) => !(c.hasLabel && c.hasLabel('shareHiddenFromTree')))
          .map(wrap),
    };
  }

  const rootW = wrap(rootApi);
  const subRoot = { note: rootW };

  // 站点绝对基址（带尾斜杠）注入模板：模板用它生成 RSS 与 OG 的绝对地址，
  // 这样即使根笔记漏配 #RSSLink，卡片/feed 也不会退化成相对路径。
  const siteBase = /^https?:\/\//i.test(pagesBase || '')
    ? String(pagesBase).replace(/\/+$/, '') + '/'
    : '';

  // 2. 选定要渲染的笔记
  // 页面角色判定与模板保持一致：**标签优先、标题兜底**（#isHome / #isCategory /
  // #isAbout，以及 RSS 的 #isRSS）。这样重命名笔记不会静默丢页面。
  const byTitle = (t) => all.find((a) => a.title === t);
  const byLabel = (l) => all.find((a) => a.hasLabel && a.hasLabel(l));
  // 页面角色优先在「内容根的直接子级」里找 —— 与模板 allChildren 的判定范围一致。
  // 子树里可能出现同一角色的重复/克隆笔记（例如 首页 下又挂了一份 分类），
  // 若直接从整棵树里取，可能取到深层那份，与模板导航指向的笔记不是同一个。
  const rootKids = rootApi.getChildNotes ? rootApi.getChildNotes() : [];
  const roleNote = (label, title) => rootKids.find((k) => k.hasLabel && k.hasLabel(label))
    || rootKids.find((k) => k.title === title)
    || byLabel(label) || byTitle(title);
  const homeApi = roleNote('isHome', '首页');
  const categoryApi = roleNote('isCategory', '分类');
  const aboutApi = roleNote('isAbout', '关于');
  const rssApi = byLabel('isRSS') || byTitle('RSS');

  // 沿「可见树」走一遍：带 shareHiddenFromTree 的整棵子树跳过（publisher 代码笔记、
  // Wenxin-Theme 资源、css/js 都不会产出页面）。克隆笔记（同一 noteId 挂在多个位置）
  // 按 noteId 去重，避免同一页面被渲染多次。
  const articleApis = [];
  const otherPageApis = [];
  (function walkVisible(node) {
    const kids = node.getChildNotes ? node.getChildNotes() : [];
    for (const c of kids) {
      if (c.hasLabel && c.hasLabel('shareHiddenFromTree')) continue;
      if (c.hasLabel && c.hasLabel('date')) {
        articleApis.push(c);
      } else if (!c.mime || /^text\/html/i.test(c.mime)) {
        // 非文章笔记只有在能当 HTML 渲染时才出页面：mindMap(application/json)、
        // markdown / code / 图片等笔记的正文不是 HTML，渲染出来只会是一堆源码。
        otherPageApis.push(c);
      }
      walkVisible(c);
    }
  })(rootApi);
  const uniqById = (list) => {
    const seen = new Set();
    return list.filter((n) => !seen.has(n.noteId) && seen.add(n.noteId));
  };

  // 除 首页/分类/关于 与文章外，其余「可见的非文章笔记」（如「关于」子树里的
  // Links/Eco）也要出页面，否则站内链接指向的路径不存在（上游分享层是每篇笔记都出页）。
  // 模板的 default 分支保证它们按 about 版式渲染，不会变成空白页。
  // RSS 笔记只输出 /rss.xml，不生成页面页。
  const pages = [];
  const seenPageIds = new Set();
  const seenBasePaths = new Set();
  // 路径规则与模板一致：shareAlias > shareId > noteId
  const basePathOf = (api) => (api.getLabelValue && api.getLabelValue('shareAlias'))
    || api.shareId || api.noteId;
  const pushPage = (api, kind) => {
    if (!api || seenPageIds.has(api.noteId)) return;
    const basePath = basePathOf(api);
    // 同一路径只出一次：克隆笔记 / 重复 shareAlias（如 首页下又有一份 分类，alias 都是
    // category）会让两个笔记争同一个 /<alias>/index.html。先入者胜 —— 角色页先入，
    // 且与模板导航（categoryUrl = './category'）指向的笔记一致。
    if (seenBasePaths.has(basePath)) {
      errors.push('跳过重复路径 /' + basePath + '/（' + api.title + ' ' + api.noteId + '）');
      return;
    }
    seenPageIds.add(api.noteId);
    seenBasePaths.add(basePath);
    pages.push({ api, kind, basePath });
  };
  pushPage(homeApi, 'home');
  pushPage(categoryApi, 'page');
  pushPage(aboutApi, 'page');
  for (const a of uniqById(articleApis)) pushPage(a, 'post');
  for (const n of uniqById(otherPageApis)) {
    if (rssApi && n.noteId === rssApi.noteId) continue;
    pushPage(n, 'page');
  }

  // 3. 渲染
  const rendered = [];
  for (const p of pages) {
    const w = wrap(p.api);
    const content = contentMap.get(p.api.noteId) || '';
    let html;
    try { html = ejsRender(template, { note: w, subRoot, content, siteBase }); }
    catch (e) { errors.push('渲染失败 ' + p.api.noteId + ': ' + e.message); continue; }
    rendered.push({ api: p.api, html, basePath: p.basePath, kind: p.kind });
  }

  let rssXml = null, rssAlias = null;
  if (rssApi) {
    const w = wrap(rssApi);
    try { rssXml = ejsRender(template, { note: w, subRoot, content: contentMap.get(rssApi.noteId) || '', siteBase }); }
    catch (e) { errors.push('RSS 渲染失败: ' + e.message); }
    rssAlias = (rssApi.shareId || rssApi.noteId);
  }

  // 4. 收集资源（从根笔记 relations + 渲染产物中扫描 api/notes/<id>/download，递归级联）
  const assets = new Map(); // id -> { local, content, mime, isText }
  const queue = [];
  const enqueueRefs = (text) => {
    const re = /api\/notes\/([A-Za-z0-9_]+)\/download/g;
    let mm; while ((mm = re.exec(text))) if (!assets.has(mm[1])) queue.push(mm[1]);
  };
  // katexCSS / katexJS 也要收：它们挂在内容根上，模板可能通过 api/notes/<id>/download 引用
  const relNames = ['shareCss', 'shareJs', 'prismCSS', 'prismJS', 'katexCSS', 'katexJS', 'mathjax', 'twikoo', 'shareFavicon'];
  for (const rn of relNames) {
    const rels = rootApi.getRelations ? rootApi.getRelations(rn) : [];
    for (const r of (rels || [])) if (r.value && !assets.has(r.value)) queue.push(r.value);
  }
  for (const r of rendered) enqueueRefs(r.html);

  // 显式打包 CDN 字体（CSS 走 jsDelivr 后不再通过 api/notes 引用字体）
  for (const id of FONT_NOTE_IDS) if (!assets.has(id)) queue.push(id);

  while (queue.length) {
    const id = queue.shift();
    if (assets.has(id)) continue;
    let asset;
    try { asset = await getAsset(id); }
    catch (e) { errors.push('资源读取失败 ' + id); continue; }
    const mime = asset.mime || 'application/octet-stream';
    const ext = extFromMime(mime);
    const local = '/assets/' + id + '.' + ext;
    const isText = typeof asset.content === 'string' || isTextMime(mime);
    const content = asset.content;
    assets.set(id, { local, content, mime, isText });
    if (isText) enqueueRefs(typeof content === 'string' ? content : content.toString('utf8'));
  }

  // 5. 改写 + 落盘
  const files = new Map();
  const pageIds = rendered.map((r) => r.basePath).concat(rssAlias ? [rssAlias] : []);
  function rewriteText(t) {
    // 把所有 api/notes/<id>/download 改写为本地资源路径
    for (const [id, a] of assets) t = t.split('api/notes/' + id + '/download').join(a.local);
    for (const id of pageIds) {
      if (id === rssAlias) continue; // RSS 不生成页面页，走下方特例
      // 后视字符集包含 ? —— 分类页标签链接形如 ./<id>?tag=xxx，
      // 缺 ? 会导致带查询串的链接漏改，相对解析后变成 /<id>/<id>?tag= 而 404
      const re = new RegExp('\\./' + escapeRegExp(id) + '(?=["\'\\s>/?])', 'g');
      t = t.replace(re, '/' + id + '/');
    }
    // RSS 笔记只输出 /rss.xml、没有 /<alias>/ 页面：指向它的链接一律改写到 /rss.xml，
    // 否则（相对 ./<alias> 或写死的 /share/<alias>）会被改写成 /<alias>/ 而 404。
    if (rssAlias) {
      const reRel = new RegExp('\\./' + escapeRegExp(rssAlias) + '(?=["\'\\s>/?])', 'g');
      t = t.replace(reRel, '/rss.xml');
      const reShare = new RegExp('(https?:\\/\\/[^\\s"\'<>]*)?\\/share\\/' + escapeRegExp(rssAlias) + '(?=["\'\\s<>])', 'g');
      t = t.replace(reShare, (_m, prefix) => (prefix || '') + '/rss.xml');
    }
    if (oldDomain) {
      t = t.split('https://' + oldDomain).join(pagesBase);
      t = t.split('http://' + oldDomain).join(pagesBase);
    }
    // RSS 里写死的 /share/<id> 链接：去掉 /share/ 段，补成 /<id>/ 目录形式
    t = t.replace(/(https?:\/\/[^\s"']+?)\/share\/([A-Za-z0-9_]+)(?=["'\s<])/g, '$1/$2/');
    return t;
  }

  for (const r of rendered) {
    const html = rewriteText(r.html);
    if (r.kind === 'home') {
      files.set('/index.html', Buffer.from(html, 'utf8'));
      files.set('/' + r.basePath + '/index.html', Buffer.from(html, 'utf8'));
    } else {
      files.set('/' + r.basePath + '/index.html', Buffer.from(html, 'utf8'));
    }
  }
  if (rssXml != null) files.set('/rss.xml', Buffer.from(rewriteText(rssXml), 'utf8'));

  for (const [, a] of assets) {
    if (a.isText) {
      const txt = typeof a.content === 'string' ? a.content : a.content.toString('utf8');
      files.set(a.local, Buffer.from(rewriteText(txt), 'utf8'));
    } else {
      files.set(a.local, Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content));
    }
  }

  files.set('/.nojekyll', Buffer.from(''));

  // CNAME：启用自定义域名时自动写入（整树重建会清掉手动放的 CNAME，必须每次带上，
  // 否则仓库里 GitHub Pages 靠它识别域名，丢了域名就失效）
  if (customDomain) {
    const dom = String(customDomain).trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (dom) files.set('/CNAME', Buffer.from(dom + '\n', 'utf8'));
  }

  // 6. 给页面 HTML 里引用的 css/js 加内容版本号（/assets/<id>.css?v=<hash>）：
  //    资源内容一变，URL 就变，浏览器/CDN 的强缓存不会命中旧样式（解决“改了发布后无刷新不生效”）。
  {
    const ver = new Map(); // '/assets/<id>.css' -> hash
    for (const [, a] of assets) {
      if (!/\.(css|js)$/.test(a.local)) continue;
      const buf = files.get(a.local);
      if (buf == null) continue;
      ver.set(a.local, hashStr(buf.toString('utf8')));
    }
    if (ver.size) {
      const re = /\/assets\/[A-Za-z0-9_]+\.(css|js)(?=["'\s>])/g;
      for (const [path, buf] of files) {
        if (!path.endsWith('.html') && path !== '/rss.xml') continue;
        const t = buf.toString('utf8').replace(re, (m) => {
          const h = ver.get(m);
          return h ? m + '?v=' + h : m;
        });
        files.set(path, Buffer.from(t, 'utf8'));
      }
    }
  }

  return { files, errors };
}

/* ============================ GitHub 推送（Git Database API） ============================ */
function httpReq(options, bodyBuf) {
  // 优先用内置 https/http（Trilium 后端通常可用）；不可用则回退全局 fetch（较新 Node）
  let send;
  try {
    const lib = options.protocol === 'http:' ? require('http') : require('https');
    send = () => new Promise((resolve, reject) => {
      const req = lib.request(options, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          let json = null;
          try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* ignore */ }
          resolve({ status: res.statusCode, json, body: buf });
        });
      });
      req.on('error', reject);
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });
  } catch (e) {
    if (typeof fetch !== 'function') throw e;
    const url = 'https://api.github.com' + options.path;
    send = async () => {
      const res = await fetch(url, { method: options.method, headers: options.headers, body: bodyBuf });
      const buf = Buffer.from(await res.arrayBuffer());
      let json = null;
      try { json = JSON.parse(buf.toString('utf8')); } catch (err) { /* ignore */ }
      return { status: res.status, json, body: buf };
    };
  }
  return send();
}

async function pushToGithub(opts) {
  const { token, owner, repo, branch, files, message, log } = opts;
  const logger = log || (() => {});
  const base = 'https://api.github.com';
  const headers = (extra) => Object.assign({
    Authorization: 'Bearer ' + token,
    'User-Agent': 'wenxin-publisher',
    'Content-Type': 'application/json',
    Accept: 'application/vnd.github+json',
  }, extra || {});

  const refRes = await httpReq({
    method: 'GET', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/refs/heads/${branch}`,
    headers: headers(),
  });
  let parentSha = null;
  if (refRes.status === 200) {
    parentSha = refRes.json.object.sha;
  } else if (refRes.status === 404 || refRes.status === 409) {
    if (refRes.status === 409) {
      // 完全空仓库：Git Data API（blobs/trees/commits）整体不可用（409 Git Repository is empty）。
      // 先用 Contents API 种一个初始 commit（.nojekyll），自动创建 main 分支后即可正常推送。
      logger('仓库为空，先用 Contents API 初始化 .nojekyll 创建初始 commit...');
      const initRes = await httpReq({
        method: 'PUT', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/contents/.nojekyll`,
        headers: headers(),
      }, Buffer.from(JSON.stringify({ message: 'init repo (wenxin-publisher)', content: '' })));
      if (initRes.status !== 200 && initRes.status !== 201) {
        throw new Error('空仓库初始化失败: ' + initRes.status + ' ' + (initRes.body && initRes.body.toString()));
      }
      const ref2 = await httpReq({
        method: 'GET', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/refs/heads/${branch}`,
        headers: headers(),
      });
      if (ref2.status !== 200) throw new Error('初始化后仍无法读取分支引用: ' + ref2.status);
      parentSha = ref2.json.object.sha;
    } else {
      // 分支不存在（404）：创建无父提交的首个 commit，再用 POST 新建分支引用。
      parentSha = null;
    }
  } else {
    throw new Error('获取分支引用失败: ' + refRes.status + ' ' + (refRes.body && refRes.body.toString()));
  }

  const tree = [];
  for (const [path, buf] of files) {
    const blobRes = await httpReq({
      method: 'POST', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/blobs`,
      headers: headers(),
    }, Buffer.from(JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' })));
    if (blobRes.status !== 201) throw new Error('创建 blob 失败: ' + path + ' ' + blobRes.status + ' ' + (blobRes.body && blobRes.body.toString()));
    tree.push({ path: path.replace(/^\//, ''), mode: '100644', type: 'blob', sha: blobRes.json.sha });
  }

  const treeRes = await httpReq({
    method: 'POST', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/trees`,
    headers: headers(),
  }, Buffer.from(JSON.stringify({ tree })));
  if (treeRes.status !== 201) throw new Error('创建 tree 失败: ' + treeRes.status);
  const treeSha = treeRes.json.sha;

  const commitRes = await httpReq({
    method: 'POST', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/commits`,
    headers: headers(),
  }, Buffer.from(JSON.stringify({ message: message || 'publish', tree: treeSha, parents: parentSha ? [parentSha] : [] })));
  if (commitRes.status !== 201) throw new Error('创建 commit 失败: ' + commitRes.status);
  const commitSha = commitRes.json.sha;

  if (parentSha) {
    // 分支已存在：更新引用
    const updRes = await httpReq({
      method: 'PATCH', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/refs/heads/${branch}`,
      headers: headers(),
    }, Buffer.from(JSON.stringify({ sha: commitSha, force: false })));
    if (updRes.status !== 200) throw new Error('更新引用失败: ' + updRes.status);
  } else {
    // 首次推送：创建分支引用
    const createRefRes = await httpReq({
      method: 'POST', hostname: 'api.github.com', path: `/repos/${owner}/${repo}/git/refs`,
      headers: headers(),
    }, Buffer.from(JSON.stringify({ ref: 'refs/heads/' + branch, sha: commitSha })));
    if (createRefRes.status !== 201) throw new Error('创建分支引用失败: ' + createRefRes.status + ' ' + (createRefRes.body && createRefRes.body.toString()));
  }

  logger('已推送 ' + files.size + ' 个文件到 ' + owner + '/' + repo + '@' + branch);
  return commitSha;
}

/* ============================ Trilium 入口 ============================ */
function getLogger() {
  return (typeof log !== 'undefined') ? log : console.log;
}

/* 从当前代码笔记沿父链向上找标题匹配的祖先笔记（用于定位容器） */
async function findAncestorByTitle(title) {
  const seen = new Set();
  // 后端 API 没有 getCurrentNote()（那是前端 API）：后端请用 api.currentNote（当前执行的代码笔记）
  // / api.startNote（脚本入口笔记）；直接执行本笔记时二者相同。
  let cur = (typeof api !== 'undefined')
    ? (api.getCurrentNote ? api.getCurrentNote() : (api.currentNote || api.startNote || null))
    : null;
  if (!cur) return null;
  while (cur) {
    if (seen.has(cur.noteId)) break;
    seen.add(cur.noteId);
    if (cur.title === title) return cur;
    const parents = (cur.getParentNotes && typeof cur.getParentNotes === 'function') ? await cur.getParentNotes() : [];
    cur = parents[0] || null; // 沿第一条父链向上
  }
  return null;
}

/* 解析 GitHub token：常量 > Wenxin-publisher 继承属性 > 私密笔记 noteId（取第一个非空） */
async function resolveGithubToken() {
  if (GITHUB_TOKEN) return GITHUB_TOKEN;
  try {
    const container = await findAncestorByTitle(PUBLISHER_CONTAINER_TITLE);
    if (container) {
      const getter = (container.getOwnedLabelValue || container.getLabelValue).bind(container);
      const v = getter(GITHUB_TOKEN_LABEL);
      if (v) return String(v).trim();
    }
  } catch (e) { /* 忽略，继续下一来源 */ }
  if (GITHUB_TOKEN_NOTE_ID) {
    try {
      const n = await api.getNote(GITHUB_TOKEN_NOTE_ID);
      const c = await n.getContent();
      if (c) return String(c).trim();
    } catch (e) { /* 忽略 */ }
  }
  return '';
}

/* 定位站点内容根：ROOT_NOTE_ID 直指 > 容器下 isSiteRoot 标签 > 容器下标题匹配 */
async function locateSiteRoot() {
  if (ROOT_NOTE_ID) return api.getNote(ROOT_NOTE_ID);
  const container = await findAncestorByTitle(PUBLISHER_CONTAINER_TITLE);
  if (!container) {
    throw new Error('未找到容器笔记「' + PUBLISHER_CONTAINER_TITLE + '」（沿父链向上）。');
  }
  const kids = await container.getChildNotes();
  const byLabel = kids.find((k) => k.hasLabel && k.hasLabel(SITE_ROOT_LABEL));
  const byTitle = kids.find((k) => k.title === SITE_ROOT_TITLE);
  const root = byLabel || byTitle;
  if (root) return root;
  // 拍平结构兼容：容器直接子级含 首页/分类/关于 之一 → 容器本身即内容根
  const titles = kids.map((k) => k.title);
  if (titles.includes('首页') || titles.includes('分类') || titles.includes('关于')) {
    return container;
  }
  throw new Error('未找到站点内容根：请在「' + PUBLISHER_CONTAINER_TITLE
    + '」下创建「' + SITE_ROOT_TITLE + '」笔记（或打 ' + SITE_ROOT_LABEL
    + ' 标签），或直接把 首页/分类/关于 放在容器下。');
}

async function publish() {
  const logger = getLogger();
  const rootApi = await locateSiteRoot();
  const tplNote = await api.getNote(TEMPLATE_NOTE_ID);
  const template = await tplNote.getContent();
  const token = await resolveGithubToken();
  const getAsset = async (id) => {
    const n = await api.getNote(id);
    const content = await n.getContent();
    return { content, mime: n.mime || 'application/octet-stream' };
  };
  const customDomain = String(CUSTOM_DOMAIN || '').trim();
  // 启用自定义域名时，页面内绝对链接基址直接指向自定义域名（避免经 github.io 再 301）
  const pagesBase = customDomain
    ? 'https://' + customDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '')
    : PAGES_BASE;
  const { files, errors } = await buildSite({
    rootApi, template, getAsset, pagesBase, oldDomain: OLD_DOMAIN,
    customDomain: customDomain || undefined, log: logger,
  });

  // ★ 测试模式：未配置 token 时只构建、不推送，返回报告，便于在 Trilium 中验证链路
  if (!token) {
    const pages = [], assets = [];
    for (const p of files.keys()) {
      if (p === '/rss.xml' || p.endsWith('.html')) pages.push(p); else assets.push(p);
    }
    const lines = [];
    lines.push('【测试模式】未配置 GITHUB_TOKEN，仅构建不推送。');
    lines.push('共 ' + files.size + ' 个文件：页面/Feed ' + pages.length + '，静态资源 ' + assets.length);
    lines.push('— 页面/Feed —');
    for (const p of pages) lines.push('  ' + p);
    lines.push('— 静态资源（前 20）—');
    for (const p of assets.slice(0, 20)) lines.push('  ' + p);
    if (errors.length) { lines.push('— 构建警告 —'); for (const e of errors) lines.push('  ! ' + e); }
    const rss = files.get('/rss.xml');
    if (rss) {
      const m = rss.toString('utf8').match(/<link>([^<]+)<\/link>/);
      lines.push('RSS 首条链接示例: ' + (m ? m[1] : '(无)'));
    }
    return lines.join('\n');
  }

  if (errors.length) logger('构建警告:\n' + errors.join('\n'));
  await pushToGithub({
    token, owner: OWNER, repo: REPO, branch: BRANCH, files,
    message: 'publish ' + new Date().toISOString(), log: logger,
  });
  return '已推送 ' + files.size + ' 个文件到 ' + OWNER + '/' + REPO + '@' + BRANCH;
}

// 在 Trilium 中运行此代码笔记即执行。日志同时写入 Wenxin-publisher 下的「发布日志」笔记
// （不依赖 Log 面板，运行后打开该笔记即可查看结果）。
if (typeof api !== 'undefined' && typeof api.getNote === 'function') {
  (async () => {
    const logger = getLogger();
    const lines = [];
    const slog = (s) => { lines.push(String(s)); try { logger(s); } catch (e) {} };
    let ok = false;
    try {
      slog('【publisher】开始执行...');
      const out = await publish();
      slog('【publisher】完成:\n' + out);
      ok = true;
    } catch (e) {
      slog('【publisher】失败: ' + (e.stack || String(e)));
    }
    try {
      const container = await findAncestorByTitle(PUBLISHER_CONTAINER_TITLE);
      if (container) {
        const kids = await container.getChildNotes();
        let logNote = kids.find((k) => k.title === '发布日志');
        const body = '<h3>' + new Date().toLocaleString() + (ok ? ' ✓ 发布完成' : ' ✗ 失败') + '</h3>'
          + '<pre style="white-space:pre-wrap">' + lines.map((s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('\n') + '</pre>';
        if (logNote && logNote.setContent) {
          await logNote.setContent(body);
        } else {
          // 后端 API 是 createTextNote（第二个参数为标题，内容按 HTML 存），没有 api.createNote
          api.createTextNote(container.noteId, '发布日志', body);
        }
      }
    } catch (e) { try { logger('（发布日志写入失败: ' + e.message + '）'); } catch (x) {} }
  })();
}

/* ── 关于「一键发布」入口（已合并为唯一入口）─────────────────
 * 本文件现在只有上方那一个自动执行入口：检测到全局 api 即执行一次 publish()，
 * 并把结果写入 Wenxin-publisher 下的「发布日志」笔记。
 * 这里原先是第二个入口（判定 typeof module === 'undefined' || module.parent === null），
 * 它在 Trilium 中同样成立 —— 一次 ▶ Execute 会跑两遍 publish()、推两个 commit，故已移除。
 * 本地 `node local/mock-publish.js` 通过 require 引入本文件，两种情况都不会误触发。
 */

module.exports = { ejsRender, buildSite, pushToGithub, publish, escapeHtml };
