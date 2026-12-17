/*
 * local/test.js —— 本地验证（不碰 Trilium、不碰 GitHub）
 * ------------------------------------------------------------
 * 1. 渲染器交叉验证：用 mock 笔记树 + 真实 Wenxin-Theme.ejs，分别用本项目精简
 *    ejsRender 与官方 ejs 渲染，断言两者逐字节一致（同时覆盖「注入 siteBase」与
 *    「不注入、退回 #RSSLink」两条基址路径）。
 * 2. 完整 buildSite 验证：断言产物结构（首页/页面副本/文章/关于子树页/RSS/级联资源）
 *    与新版模板特性（相关阅读、标签篇数角标、og:url 绝对地址、RSS 绝对链接与首字节）。
 *
 * 用法：node local/test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const { ejsRender, buildSite } = require('../publisher/publisher.js');
const ejs = require('ejs');

const THEME_EJS = path.join(__dirname, '..', 'theme', 'Wenxin-Theme.ejs');
const template = fs.readFileSync(THEME_EJS, 'utf8');

const PAGES_BASE = 'https://pages.example.com';
const OLD_DOMAIN = 'note.seaflowing.cn';

/* ---------- mock：一个尽量贴近 Trilium note API 的工厂 ---------- */
function makeNote(spec, assetStore) {
  const labels = spec.labels || {};
  const relations = spec.relations || {};
  const api = {
    noteId: spec.id,
    title: spec.title,
    shareId: spec.shareId || spec.id,
    dateCreated: spec.dateCreated || '2026-01-01T00:00:00.000Z',
    _content: spec.content || '',
    hasLabel: (n) => Array.isArray(labels[n]) && labels[n].length > 0,
    getLabelValue: (n) => (labels[n] && labels[n][0] != null ? labels[n][0] : null),
    getLabels: (n) => (labels[n] || []).map((v) => ({ value: v })),
    getRelations: (n) => (relations[n] || []).map((v) => ({ value: v })),
    getContent: () => api._content,
    getChildNotes: () => (spec.children || []).map((c) => makeNote(c, assetStore)),
  };
  return api;
}

const assetStore = {
  css1: { content: 'body{font:url(api/notes/font1/download);}', mime: 'text/css' },
  js1: { content: 'console.log("wenxin");', mime: 'application/javascript' },
  font1: { content: Buffer.from([0, 1, 2, 3]), mime: 'font/woff2' },
  img1: { content: Buffer.from([9, 8, 7]), mime: 'image/png' },
  fav1: { content: '<svg>snail</svg>', mime: 'image/svg+xml' },
};

const post1 = {
  id: 'post1', title: '我的第一篇文章', shareId: 'post1',
  labels: { date: ['2026-07-30T10:00'], author: ['博主'], tag: ['Trilium', 'CSS'], summary: ['摘要'] },
  content: '<p>正文 <em>高亮</em>，配图：<img src="api/notes/img1/download"></p>',
};
const post2 = {
  id: 'post2', title: '第二篇', shareId: 'post2',
  labels: { date: ['2026-06-01T09:00'], tag: ['Trilium'] },
  content: '<p>第二篇正文</p>',
};
const post3 = {
  id: 'post3', title: '第三篇', shareId: 'post3',
  labels: { date: ['2026-05-01T09:00'], tag: ['CSS'] },
  content: '<p>第三篇正文</p>',
};

const root = makeNote({
  id: 'container', title: 'Wenxin-publisher', shareId: 'container',
  labels: {
    siteName: ['光子海'], siteDescription: ['一个极简博客'], bloggerName: ['博主'],
    // 站点绝对基址的兜底来源（发布器注入 siteBase 时优先用它）
    RSSLink: [PAGES_BASE + '/rss.xml'],
  },
  relations: { shareCss: ['css1'], shareJs: ['js1'], shareFavicon: ['fav1'], prismCSS: ['css1'], prismJS: ['js1'] },
  children: [
    // 首页：故意用「标题 + #isHome 标签」之外的名字，验证「标签优先」
    {
      id: 'home', title: '博客首页', shareId: 'home', labels: { isHome: [''], shareAlias: ['home'] },
      content: '<p>欢迎</p>', children: [post1, post2, { ...post3 }],
    },
    // 分类：标题 + 标签都给（真实树里 分类 是克隆笔记，这里用同 noteId 造克隆）
    { id: 'cat', title: '分类', shareId: 'cat', labels: { isCategory: [''] }, content: '', children: [post1, post3] },
    {
      id: 'about', title: '关于', shareId: 'about', labels: { isAbout: [''] },
      content: '<p>关于我 <a href="https://note.seaflowing.cn/share/legacy">旧域名链接</a></p>',
      children: [
        { id: 'rss', title: 'RSS', shareId: 'rss', labels: { isRSS: [''], shareAlias: ['rss'] }, content: '' },
        // 关于子树里的非文章笔记：新版模板/发布器会给它出页面（pageType=about）
        { id: 'links', title: 'Links', shareId: 'links', labels: { shareAlias: ['links'] }, content: '<p>友链</p>' },
      ],
    },
    // 隐藏子树（代码/资源区）：整棵子树都不应出页面
    {
      id: 'hide', title: 'Wenxin-Theme', shareId: 'hide', labels: { shareHiddenFromTree: [''] },
      content: '', children: [{ id: 'code1', title: 'custom.js', shareId: 'code1', content: '// code' }],
    },
  ],
});

/* ---------- 1. 渲染器交叉验证 ---------- */
function wrap(api, contentMap) {
  const content = contentMap.get(api.noteId) || '';
  return {
    noteId: api.noteId, title: api.title, shareId: api.shareId || api.noteId, dateCreated: api.dateCreated,
    hasLabel: (n) => api.hasLabel(n), getLabelValue: (n) => api.getLabelValue(n),
    getLabels: (n) => api.getLabels(n), getRelations: (n) => api.getRelations(n),
    getContent: () => content,
    getChildNotes: () => api.getChildNotes().map((c) => wrap(c, contentMap)),
    getVisibleChildNotes: () => api.getChildNotes().filter((c) => !c.hasLabel('shareHiddenFromTree')).map((c) => wrap(c, contentMap)),
  };
}

(async () => {
  const all = [];
  async function collect(api) { all.push(api); for (const k of api.getChildNotes()) await collect(k); }
  await collect(root);
  const contentMap = new Map();
  for (const a of all) contentMap.set(a.noteId, a.getContent());

  const homeApi = all.find((a) => a.id === 'home') || all.find((a) => a.noteId === 'home');
  const subRoot = { note: wrap(root, contentMap) };

  // 两条基址路径都要与官方 ejs 一致
  const locales = [
    { name: '注入 siteBase', locals: { note: wrap(homeApi, contentMap), subRoot, content: contentMap.get('home'), siteBase: PAGES_BASE + '/' } },
    { name: '退回 #RSSLink', locals: { note: wrap(homeApi, contentMap), subRoot, content: contentMap.get('home') } },
  ];
  for (const c of locales) {
    const mine = ejsRender(template, c.locals);
    const official = ejs.render(template, c.locals);
    assert.strictEqual(mine, official, `ejsRender 与官方 ejs 渲染结果不一致（${c.name}）`);
  }
  console.log('✓ 渲染器交叉验证通过：ejsRender === 官方 ejs（首页分支，注入与不注入 siteBase 两种）');

  /* ---------- 2. 完整 buildSite 验证 ---------- */
  const getAsset = async (id) => assetStore[id] || { content: '', mime: 'application/octet-stream' };
  const { files, errors } = await buildSite({
    rootApi: root, template, getAsset,
    pagesBase: PAGES_BASE, oldDomain: OLD_DOMAIN,
    log: () => {},
  });

  if (errors.length) console.warn('构建警告:\n' + errors.join('\n'));

  const names = Array.from(files.keys()).sort();
  console.log('\n产物文件(' + files.size + '):');
  for (const n of names) console.log('  ' + n);

  const text = (p) => (files.has(p) ? files.get(p).toString('utf8') : '');

  // 页面集合
  assert.ok(files.has('/index.html'), '缺少 /index.html');
  assert.ok(files.has('/home/index.html'), '缺少首页页面副本 /home/index.html（#shareAlias=home）');
  assert.ok(files.has('/cat/index.html'), '缺少 /cat/index.html（#isCategory 标签）');
  assert.ok(files.has('/about/index.html'), '缺少 /about/index.html（#isAbout 标签）');
  assert.ok(files.has('/links/index.html'), '缺少「关于」子树非文章页 /links/index.html');
  assert.ok(!names.some((n) => n.includes('code1')), '隐藏子树（shareHiddenFromTree）不应产出页面');
  for (const p of ['post1', 'post2', 'post3']) assert.ok(files.has('/' + p + '/index.html'), '缺少 /' + p + '/index.html（克隆笔记去重失败？）');

  // 资源与元文件
  assert.ok(files.has('/assets/css1.css'), '缺少 /assets/css1.css');
  assert.ok(files.has('/assets/js1.js'), '缺少 /assets/js1.js');
  assert.ok(files.has('/assets/font1.woff2'), '缺少级联资源 /assets/font1.woff2（CSS 中的字体）');
  assert.ok(files.has('/assets/img1.png'), '缺少级联资源 /assets/img1.png（文章中的图片）');
  assert.ok(files.has('/.nojekyll'), '缺少 /.nojekyll');

  // 首页：全站文章（克隆笔记只算一次）+ 导航固定顺序
  const homeHtml = text('/index.html');
  assert.strictEqual((homeHtml.match(/class="post-item"/g) || []).length, 3, '首页文章数应为 3（排除「关于」子树、克隆去重）');
  assert.ok(/<body class="page-home"/.test(homeHtml), '首页 <body> class 应为 page-home（#isHome 标签生效）');
  assert.ok(homeHtml.includes('/post1/'), '首页文章链接未改写为 /post1/');
  assert.ok(homeHtml.includes('/assets/css1.css'), '资源链接未改写为 /assets/css1.css');
  assert.ok(/\.css\?v=/.test(homeHtml) && /\.js\?v=/.test(homeHtml), '资源未带 ?v= 内容版本号');
  assert.ok(!homeHtml.includes('api/notes/'), '仍存在 api/notes/ 未改写');
  assert.ok(homeHtml.trimStart().startsWith('<!DOCTYPE html>'), '首页 HTML 结构异常');
  const navText = (homeHtml.match(/<nav class="site-nav"[\s\S]*?<\/nav>/) || [''])[0];
  assert.ok(navText.indexOf('博客首页') < navText.indexOf('分类') && navText.indexOf('分类') < navText.indexOf('关于'),
    '侧栏导航顺序应为 首页 → 分类 → 关于');

  // 文章页：相关阅读 / og:url 绝对地址 / 正文按 about 版式
  const postHtml = text('/post1/index.html');
  assert.ok(postHtml.includes('class="related-posts"'), '文章页缺少相关阅读区块');
  assert.strictEqual((postHtml.match(/class="related-item"/g) || []).length, 2, '相关阅读应命中 2 篇（共用 Trilium / CSS 标签）');
  assert.ok(postHtml.includes('<meta property="og:url" content="' + PAGES_BASE + '/post1">'), 'og:url 应为绝对地址');
  assert.ok(postHtml.includes('<meta property="og:site_name" content="光子海">'), 'og:site_name 应取 #siteName');
  assert.ok(postHtml.includes('/assets/img1.png'), '文章内图片未改写');
  assert.ok(!postHtml.includes('api/notes/'), '文章仍存在 api/notes/ 未改写');

  // 关于子树页面：pageType=about + 旧域名链接改写
  const linksHtml = text('/links/index.html');
  assert.ok(/<body class="page-about"/.test(linksHtml), '「关于」子树页面 <body> class 应为 page-about');
  const aboutHtml = text('/about/index.html');
  assert.ok(!aboutHtml.includes(OLD_DOMAIN), '模板/正文里仍存在旧域名');
  assert.ok(aboutHtml.includes(PAGES_BASE + '/legacy/'), '旧域名 /share/<id> 链接未改写为 Pages 绝对地址');

  // 分类页：标签篇数角标
  const catHtml = text('/cat/index.html');
  assert.strictEqual((catHtml.match(/class="taxonomy-count"/g) || []).length, 2, '分类页标签篇数角标数量应为 2（Trilium / CSS）');
  assert.ok(/<body class="page-category"/.test(catHtml), '分类页 <body> class 应为 page-category');

  // RSS：首字节、绝对链接、署名、无游离 </html>
  const rss = text('/rss.xml');
  assert.ok(rss.startsWith('<?xml '), 'RSS 首字节必须是 XML 声明');
  assert.strictEqual((rss.match(/<item>/g) || []).length, 3, 'RSS item 数应为 3');
  assert.ok(rss.includes('<link>' + PAGES_BASE + '/</link>'), 'RSS channel link 应为站点根');
  assert.ok(rss.includes('<atom:link href="' + PAGES_BASE + '/rss.xml"'), 'RSS atom:link self 应指向 /rss.xml');
  assert.ok(rss.includes('<' + 'link>' + PAGES_BASE + '/post1</link>'), 'RSS item 链接应为绝对地址');
  assert.ok(rss.includes('<dc:creator>博主</dc:creator>'), 'RSS 缺少 dc:creator 署名');
  assert.ok(rss.includes('<category>Trilium</category>'), 'RSS 缺少 category 标签');
  assert.ok(rss.trimEnd().endsWith('</rss>'), 'RSS 结尾应恰好是 </rss>（不能有游离 </html>）');
  assert.ok(!rss.includes('&lt;p&gt;'), 'RSS 正文被转义成 &lt;p&gt;（CDATA 内必须原样输出）');
  assert.ok(!rss.includes(OLD_DOMAIN), 'RSS 仍存在旧域名');

  const cssText = text('/assets/css1.css');
  assert.ok(cssText.includes('/assets/font1.woff2'), 'CSS 内字体未改写');

  // 写一份到 local/dist 便于人工查看（直接覆盖，避免 rm 被环境拦截）
  const outDir = path.resolve(__dirname, 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  for (const [p, buf] of files) {
    const full = path.join(outDir, p.replace(/^\//, ''));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buf);
  }
  console.log('\n✓ buildSite 验证全部通过，产物已写入 local/dist/');
})().catch((e) => { console.error('✗ 验证失败:', e.message); process.exit(1); });
