/*
 * 配置样例（不要直接改 publisher.js，可在此对照填写后誊进 Trilium 代码笔记顶部的常量区）
 * 注意：真正的源是 publisher/publisher.js —— 本文件只是对照表，改完记得两边对齐。
 */
module.exports = {
  // ── 内容根 ──────────────────────────────────────────────────────────────
  // 推荐留空 ROOT_NOTE_ID，自动定位：容器下带 isSiteRoot 标签的笔记 → 标题「站点」
  // → 都没有但容器直接子级含 首页/分类/关于（拍平结构）→ 容器本身即内容根。
  ROOT_NOTE_ID: '',                     // 兼容旧方式：直接指定内容根 noteId
  SITE_ROOT_TITLE: '站点',              // 容器下按标题查找的内容根
  SITE_ROOT_LABEL: 'isSiteRoot',        // 或带此标签的笔记（优先）
  TEMPLATE_NOTE_ID: '8iWgg6amUrwm',     // Wenxin-Theme.ejs 笔记 noteId（容器 Wenxin-Theme 组内，sync 脚本维护）

  // ── GitHub Pages ───────────────────────────────────────────────────────
  OWNER: 'your-github-name',            // GitHub 用户名 / 组织
  REPO: 'your-repo',                    // 仓库名
  BRANCH: 'main',                       // Pages 分支（用户页仓库必须 main）
  PAGES_BASE: 'https://your-name.github.io', // Pages 根地址
  OLD_DOMAIN: 'note.seaflowing.cn',     // 正文/模板里可能出现的旧域名，会被替换为 PAGES_BASE
  CUSTOM_DOMAIN: '',                    // 自定义域名（如 'photonsea.cn'）：自动写 CNAME + 绝对链接改用它；留空则不启用

  // ── GitHub Token ───────────────────────────────────────────────────────
  // 优先级：GITHUB_TOKEN 常量 > Wenxin-publisher 容器上的继承属性 githubToken > GITHUB_TOKEN_NOTE_ID 笔记
  GITHUB_TOKEN: '',                     // 直接填 token 时用（不建议，会被同步进仓库/笔记）
  GITHUB_TOKEN_LABEL: 'githubToken',    // 容器上的属性名（推荐：可继承属性定义 label:githubToken）
  PUBLISHER_CONTAINER_TITLE: 'Wenxin-publisher', // 存放 token 的容器笔记标题（沿父链向上找）
  GITHUB_TOKEN_NOTE_ID: '',             // 或填存放 token 的笔记 noteId（兜底）

  // ── 字体（jsDelivr CDN） ────────────────────────────────────────────────
  // CSS 里的 @font-face 走 https://cdn.jsdelivr.net/gh/<owner>/<repo>@<branch>/assets/<id>.woff2，
  // 因此这些字体笔记必须显式打包成 /assets/<id>.woff2（发布器不再从 CSS 里发现它们）。
  FONT_NOTE_IDS: [
    'zpVGmdh3JoS8', 'zKUphTYygN7D', 'MyRLV8Ym4Zwm',
    '4Q8VVjJgURad', 'uGfDuwEqAKpc', 'H7vvAArYhvZL',
  ],

  // ── 站点/文章属性（写在 Trilium 笔记上，不在本文件） ──────────────────────
  // 页面角色（容器直接子级）：#isHome / #isCategory / #isAbout / #isRSS
  //   标签优先、标题（首页/分类/关于/RSS）兜底 —— 加了标签后改标题不会把页面变成空白页。
  // 站点属性（挂内容根）：#siteName #siteDescription #bloggerName
  //   #RSSLink（http(s) 绝对地址，如 https://<域名>/rss.xml：RSS 与 og:url/og:image 的基址来源）
  //   #rssTimezone（默认 +0800）#authorEmail（不填则 feed 不发 <author>，署名走 dc:creator）
  // 文章属性：#date（是不是文章的唯一开关）#tag #author #summary #shareAlias #cover
  // 隐藏标记：#shareHiddenFromTree（publisher / Wenxin-Theme 必须带，否则代码与资源会被当成页面发布）
};
