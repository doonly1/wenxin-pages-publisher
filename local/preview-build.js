/*
 * local/preview-build.js —— 用真实 Trilium 树 + 本地模板构建站点，**不推送**
 * ------------------------------------------------------------
 * 与 mock-publish.js 的区别（很重要）：
 *   · mock-publish.js 走 publisher.js 的完整 publish()，容器上配了 githubToken
 *     ⇒ 会**真实推送到 GitHub Pages**；
 *   · 本脚本只调 buildSite()，产物落在 local/dist-preview/，用来安全地预览
 *     「新模板 + 真实笔记树」的渲染结果（改模板/改 CSS 后先跑它）。
 *
 * 用法：
 *   node local/preview-build.js                 # 用本地 theme/Wenxin-Theme.ejs（默认，源）
 *   node local/preview-build.js --tpl=trilium   # 用 Trilium 里的模板副本（= 真正发布读的那份）
 *   node local/preview-build.js --out=dist-x    # 自定义输出目录
 *
 * 只读 Trilium（notes get / get-content），不发任何写请求。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { makeGlobalApi, makeGetAsset, CONTAINER_ID } = require('./mock-trilium.js');
const { buildSite } = require('../publisher/publisher.js');

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const hit = args.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.split('=').slice(1).join('=') : dflt;
};
const TPL_FROM = opt('tpl', 'local');
const OUT_DIR = path.resolve(__dirname, opt('out', 'dist-preview'));

// 与 publisher.js 顶部常量保持一致（预览用；改域名时两边都要改）
const PAGES_BASE = 'https://photonsea.cn';
const OLD_DOMAIN = 'note.seaflowing.cn';
const CUSTOM_DOMAIN = 'photonsea.cn';

async function main() {
  const tplPath = TPL_FROM === 'trilium'
    ? null
    : path.join(__dirname, '..', 'theme', 'Wenxin-Theme.ejs');

  const { container, api } = makeGlobalApi({ containerId: CONTAINER_ID });
  global.api = api; // publisher.js 的若干常量/工具依赖全局 api 存在

  let template;
  if (tplPath) {
    template = fs.readFileSync(tplPath, 'utf8');
    console.log('模板来源: 本地 ' + path.relative(process.cwd(), tplPath));
  } else {
    const tplNote = await api.getNote('8iWgg6amUrwm');
    template = await tplNote.getContent();
    console.log('模板来源: Trilium 笔记 8iWgg6amUrwm（发布器实际读取的那份）');
  }
  console.log('模板长度:', template.length, 'B');
  console.log('内容根:', container.title, CONTAINER_ID);
  console.log();

  const t0 = Date.now();
  const { files, errors } = await buildSite({
    rootApi: container,
    template,
    getAsset: makeGetAsset(),
    pagesBase: PAGES_BASE,
    oldDomain: OLD_DOMAIN,
    customDomain: CUSTOM_DOMAIN,
    log: (s) => console.log('[build] ' + s),
  });

  // 落盘
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [p, buf] of files) {
    const full = path.join(OUT_DIR, p.replace(/^\//, ''));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buf);
  }

  /* ---------- 统计与体检 ---------- */
  const pagePaths = [], assetPaths = [], metaPaths = [];
  for (const p of files.keys()) {
    if (p.endsWith('.html') || p === '/rss.xml') pagePaths.push(p);
    else if (p === '/.nojekyll' || p === '/CNAME') metaPaths.push(p);
    else assetPaths.push(p);
  }
  pagePaths.sort();

  const home = files.get('/index.html').toString('utf8');
  // 挑一篇真正的文章页（<body class="page-post">），不要误取 /home/ 之类的页面副本
  const post = pagePaths.find((p) => p.endsWith('.html') && files.get(p).toString('utf8').includes('class="page-post"'));
  const postHtml = post ? files.get(post).toString('utf8') : '';
  const rss = files.has('/rss.xml') ? files.get('/rss.xml').toString('utf8') : '';
  const count = (s, re) => (s.match(re) || []).length;

  const lines = [];
  lines.push('— 产物 —');
  lines.push('  总文件 ' + files.size + ' ｜ 页面/Feed ' + pagePaths.length + ' ｜ 静态资源 ' + assetPaths.length + ' ｜ 元文件 ' + metaPaths.join(' '));
  lines.push('— 首页 —');
  lines.push('  文章条目 ' + count(home, /class="post-item"/g) + ' ｜ 年份分组 ' + count(home, /class="year-group"/g) +
    ' ｜ CSS ' + count(home, /<link[^>]+\.css/g) + ' ｜ JS ' + count(home, /<script[^>]+\.js/g));
  lines.push('  导航: ' + (home.match(/<nav class="site-nav"[\s\S]*?<\/nav>/) || [''])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  lines.push('— 文章页（示例 ' + (post || '无') + '）—');
  lines.push('  相关阅读块 ' + count(postHtml, /class="related-posts"/g) + ' ｜ 相关条目 ' + count(postHtml, /class="related-item"/g) +
    ' ｜ 上一篇/下一篇 ' + count(postHtml, /class="post-nav-/g));
  lines.push('  og:url = ' + ((postHtml.match(/<meta property="og:url" content="([^"]*)"/) || [])[1] || '(无)'));
  lines.push('  og:image = ' + ((postHtml.match(/<meta property="og:image" content="([^"]*)"/) || [])[1] || '(无)'));
  lines.push('  og:site_name = ' + ((postHtml.match(/<meta property="og:site_name" content="([^"]*)"/) || [])[1] || '(无)'));
  lines.push('— 分类页 —');
  const cat = pagePaths.find((p) => /^\/(category|分类)/.test(p)) || '';
  const catHtml = cat ? files.get(cat).toString('utf8') : '';
  lines.push('  ' + (cat || '(未生成)') + ' ｜ 标签 ' + count(catHtml, /class="taxonomy-tag"/g) +
    ' ｜ 篇数角标 ' + count(catHtml, /class="taxonomy-count"/g));
  lines.push('— RSS —');
  lines.push('  首字节 ' + JSON.stringify(rss.slice(0, 6)) + ' ｜ item ' + count(rss, /<item>/g) +
    ' ｜ category ' + count(rss, /<category>/g) + ' ｜ dc:creator ' + count(rss, /<dc:creator>/g));
  lines.push('  channel link = ' + ((rss.match(/<link>([^<]*)<\/link>/) || [])[1] || '(无)'));
  lines.push('  atom:link    = ' + ((rss.match(/<atom:link href="([^"]*)"/) || [])[1] || '(无)'));
  lines.push('  首条 pubDate = ' + ((rss.match(/<pubDate>([^<]*)<\/pubDate>/) || [])[1] || '(无)'));
  lines.push('— 链接改写体检 —');
  let leftover = 0, verOk = 0, verBad = 0;
  for (const [p, buf] of files) {
    if (p.endsWith('.html') || p === '/rss.xml') {
      const t = buf.toString('utf8');
      leftover += count(t, /api\/notes\//g);
      verOk += count(t, /\.(css|js)\?v=/g);
      verBad += count(t, /\/assets\/[A-Za-z0-9_]+\.(css|js)"/g);
    }
  }
  lines.push('  残留 api/notes/ ' + leftover + ' 处（应为 0）｜ 带版本号资源 ' + verOk + ' ｜ 未带版本号 ' + verBad);
  lines.push('— 页面清单 —');
  for (const p of pagePaths) lines.push('  ' + p);

  console.log(lines.join('\n'));
  if (errors.length) {
    console.log('\n— 构建警告 —');
    for (const e of errors) console.log('  ! ' + e);
  }
  console.log('\n产物目录: ' + path.relative(process.cwd(), OUT_DIR) + '（未推送任何内容，耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's）');

  if (!pagePaths.length || !rss) process.exitCode = 1;
}

main().catch((e) => { console.error('预览构建失败: ' + (e.stack || e)); process.exit(1); });
