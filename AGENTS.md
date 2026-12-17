# AGENTS.md — Agent 工作指导（Wenxin → GitHub Pages 发布器）

本文件是面向 AI Agent / 协作者的操作手册，与 README 互补：README 讲「是什么」，
本文件讲「怎么干、按什么顺序、别踩哪些坑」。**改动代码或发布前先读它。**

## 项目定位

Trilium（Wenxin）后端代码笔记直接读笔记树 → 用 EJS 模板渲染 → 递归收集资源 →
改写路径 → 经 GitHub API 推送到 Pages 分支。Trilium 同时充当 CMS 与构建/部署器，
GitHub 只做静态托管。构建数据直接来自 Trilium 后端 API，与公开的 `/share/` 分享层无关。

数据流：

```
本地 theme/  +  本地 publisher/（代码）  ──同步──▶  Trilium 代码笔记（source of record）
                                                │ buildSite（拉真实树）
                                                ▼
本地 mock-publish.js ──真推──▶ GitHub Pages 分支（整树重建）──▶ 自定义域名 photonsea.cn
```

## 四条重要约定（先记这四个）

1. **本地是 theme 的 source of truth**，Trilium 是消费副本；不要反向改 Trilium。
2. **发布走 `node local/mock-publish.js`（真实推送），或在 Trilium 的 `publisher.js` 代码笔记点 ▶ Execute（写入「发布日志」）；只看效果走 `node local/preview-build.js`（不推送）**。
   改 `publisher.js`/`check-config.js` 前先 `TRILIUM_DRY=1 node sync/sync-via-cli.js` 比对云端是否更新过，避免旧版覆盖。
3. **两条同步通道互不替代**：代码/模板走 `sync-via-cli.js`，CSS/JS 资源走 `sync-resources.js`
   （后者防 Trilium 把 `text/css` 存成 HTML 污染）。
4. **`theme/` 是上游主题 `../wenxin-theme` 的副本 + 本地补丁**：改模板/样式前先跑 `node local/theme-drift.js`，
   移植上游用「整文件拷贝 + 重打补丁」，补丁清单见下方专章。

## 关键命令（一条龙流程）

在项目根目录（node 在 PATH 或写全路径）。

```bash
# 0)（改模板/样式前）看上游主题 ../wenxin-theme 有没有新改动
node local/theme-drift.js
# 0.5)（改过笔记树结构：移动/克隆/改名/加标签）先做结构体检
node local/tree-dump.js
# 1) 同步运行时代码笔记（4 个）
node sync/sync-via-cli.js
# 2) 同步 CSS/JS 资源笔记（强制 set-content，保证干净副本）
node local/sync-resources.js
# 3) 构建 + 发布到 GitHub Pages（真实推送）
node local/mock-publish.js
```

改模板 / 改样式期间的**安全预览链**（不写 Trilium、不推 GitHub）：
```bash
node local/test.js                         # 纯本地：渲染器 vs 官方 ejs 交叉验证 + 产物断言
node local/preview-build.js                # 真实 Trilium 树 + 本地模板 → local/dist-preview/
node local/preview-build.js --tpl=trilium  # 同上，但用 Trilium 里的模板副本（发布真正读的那份）
```
> ⚠️ `mock-publish.js` 会**真实推送**（容器上有 githubToken 就走真发布）；只想看效果一律用 `preview-build.js`。

单跑检查不发：
```bash
TRILIUM_DRY=1 node sync/sync-via-cli.js    # 预览代码笔记差异
node local/sync-resources.js               # 默认即显示同步差异
```

取真实数据（本地脚本用 `path.join(__dirname,'..','..','trilium.exe')` 相对路径定位 CLI，
要求 `trilium.exe` 在**项目上级目录**）：
```bash
trilium.exe notes search <关键词> -f json
trilium.exe notes get <id> -f json
trilium.exe notes get-content <id>
trilium.exe attributes delete <attributeId> -f json     # 删关系/属性
trilium.exe attributes create --note <id> --type relation --name shareCss --value <noteId> -f json
```

## 上游主题跟踪与本地补丁（★ 改模板/样式前必读）

`theme/` 是同级 git 仓库 `../wenxin-theme`（Wenxin Theme for Trilium Notes）的副本，
但带着**发布器必须的本地补丁** —— 上游按 Trilium `/share/` 的路径模型写，
发布站是 GitHub Pages 整树重建，URL 模型不同。

```bash
node local/theme-drift.js            # 摘要：一致 / 已打补丁 / 需要移植
node local/theme-drift.js --diff     # 额外把差异 diff 写进 .workbuddy/theme-drift/
node local/theme-drift.js --strict   # 存在「真实漂移」时 exit 1（可当发布前置检查）
```

本地补丁清单（权威在 `local/theme-drift.js` 的 `PATCHES`；补丁行数变了它会报「上游同期也改了这里」）：

| 文件 | 补丁 | 为什么 |
|---|---|---|
| `Wenxin-Theme.ejs` | 7 处：导航固定顺序（首页→分类→关于）、`resolveSiteBase()`（优先发布器注入的 `siteBase`）、RSS 基址与 `atom:link self` 落 `/rss.xml`、`og:site_name` 取 `#siteName`、首页 = 全站文章（排除「关于」子树） | 发布站 feed 在 `/rss.xml`、首页在 `/`、内容根笔记标题是「Wenxin-publisher」不能当站名；首页文章不依赖「分类」挂在哪一层 |
| `css/fonts.css` `css/phosphor.css` | 字体 src 改 jsDelivr 绝对地址 | 发布站没有 `/api/notes/<id>/download` 端点，字体靠 CDN + `FONT_NOTE_IDS` 显式打包 |
| `css/pages/error.css` | 规则加 `body.page-error` 限定 | 发布器把**全部** CSS 打进**每个**页面，页面级 CSS 不限定会污染全站（曾导致 sidebar 整块 `display:none`） |
| `css/pages/archive.css` | 去掉上游连写 3 次的 `margin-bottom` 冗余 | 渲染等价，纯去噪 |
| `favicon.svg` | 本地专有 | φ（光子符号）变形，透明底，上游仓库没有 |

移植上游改动的固定顺序（跳步就会「改了不生效」）：

1. `node local/theme-drift.js --diff` 看上游改了什么；
2. **整文件拷贝**上游文件到 `theme/`（★ 不要手工三方合并），再重打上表补丁；
3. `node local/test.js`；
4. `node local/preview-build.js`（真实树预览，不推送）；
5. 改过 CSS/JS → `sync-resources.js`；改过模板/脚本 → `sync-via-cli.js`；再 `mock-publish.js` 发布。

## 关键 ID / 常量映射（若失效，请用 notes search 重新定位）

| 含义 | 值 | 存放 |
|---|---|---|
| 内容根（容器）Wenxin-publisher | 容器本身即根，`ROOT_NOTE_ID` 定位，可为空自动定位 | publisher/publisher.js 顶部 |
| 渲染模板 `Wenxin-Theme.ejs` | `TEMPLATE_NOTE_ID = 8iWgg6amUrwm` | publisher/publisher.js 顶部 |
| publisher.js 代码笔记 | `ynwPc3X8VeR5` | Trilium（本地 publisher/） |
| config.example.js 代码笔记 | `bqG5DzOTWXMg` | Trilium（本地 publisher/） |
| check-config.js 代码笔记 | `fMZPUZkDhwIE` | Trilium（本地 publisher/） |
| katex.min.js 资源 | `IcKpiyRwKWTo` | Trilium |
| 自定义域名 | `CUSTOM_DOMAIN = photonsea.cn` | publisher/publisher.js 顶部 |
| GitHub PAT | `GITHUB_TOKEN` / 继承 label `githubToken` | publisher/publisher.js 顶部 + 容器属性 |

> ID 因重建可能变动，**权威来源是 `sync/sync-via-cli.js` 与 `local/sync-resources.js` 里的清单**，
> 代码顶部的常量以 `publisher/publisher.js` 为准。

## 内容树结构（容器即根，首页/分类/关于平级）

```
Wenxin-publisher                          ← ★ 内容根（容器本身，站点属性挂在这里）
├── 首页      (Bsac6Ria6CoL #isHome  alias=home)      → / 与 /home/
│   ├── <文章 …>
│   └── 分类  (9QBTZE41o7hc #isCategory alias=category)  ← 与容器下那份互为克隆
├── 分类      (t9pgpMFd21Xe #isCategory alias=category) → /category/
│   └── 1物理 / 2生态 / 3市场 / 4计算 / 5历史 / 8随感    ← 学科容器（无 alias，路径用 noteId）
├── 关于      (Rim4SdInAfLt #isAbout  alias=about)     → /about/
│   ├── RSS   (dJoU4V2JQiYD #isRSS    alias=rss)        → /rss.xml（不出页面页）
│   └── Now   (6OSkwQFmnVGd alias=now)                  → /now/
├── publisher     [shareHiddenFromTree]   ← 代码笔记（sync-via-cli 同步维护）
└── Wenxin-Theme  [shareHiddenFromTree]   ← 主题资源（本地 theme/ 同步维护）
```

> 2026-09-20 起：首页 / 关于 / 分类 / RSS 都是**主站（Wenxin-Notes）笔记的克隆**，
> 本站与主站共用同一批笔记（改内容两边同时生效）。除 首页/分类/关于 外的角色笔记
> 可以挂在子树里（RSS 在「关于」下即可），**导航角色必须挂在容器直接子级**。

首页/分类/关于是容器的**直接子节点、三兄弟平级**（不要臆测嵌套关系）。

页面角色判定 = **标签优先、标题兜底**：`#isHome` / `#isCategory` / `#isAbout` / `#isRSS`（
已全部打上，改标题不会把页面静默变成 default 页）。三处判定范围**必须一致**：
模板的 `allChildren` 与 publisher 的 `rootKids` 都只看**内容根的直接子级** ——
所以 首页/分类/关于 必须在容器下这一层；若换成子树里的克隆，导航项与页面角色都会认不到。

另外三条页面生成规则（2026-09-20 补）：

1. 可见树里**非文章笔记也会出页面**（模板 about / 默认分支渲染标题+正文），所以
   `publisher` / `Wenxin-Theme` 必须保持 `#shareHiddenFromTree`（整棵子树不出页）；
   学科容器（1物理/2生态/…）没有 `#shareAlias`，路径用 noteId，属正常（页面只有标题）。
2. 非文章笔记**只有 mime=text/html 才出页面**：mindMap(application/json)、markdown、code、图片
   等笔记正文不是 HTML，渲染出来是一堆源码，直接跳过（文章不受此限，仍按 #date 出页）。
3. 同一路径只出一次：克隆笔记 / 重复 `#shareAlias`（例如 首页下又挂了一份 分类，
   alias 都是 category）会让两个笔记争同一个 `/<alias>/index.html` —— **先入者胜**，
   角色页先入（与模板导航 `categoryUrl` 指向的笔记一致），其余只记一条构建警告。

## 本地目录 ↔ Trilium 节点对应（镜像关系）

本地是 source of truth，目录结构与 Trilium 树一一对应，其余（local/ sync/ 及文档）是本地工具：

| 本地 | Trilium（Wenxin-publisher 容器下） | 同步通道 |
|---|---|---|
| `publisher/`（publisher.js / check-config.js / config.example.js） | `publisher/` 节点（3 个 code 笔记） | `sync/sync-via-cli.js` |
| `theme/`（Wenxin-Theme.ejs + css/js/…） | `Wenxin-Theme/` 节点 | 模板走 `sync-via-cli.js`，CSS/JS 走 `local/sync-resources.js` |

> 被删的 7 个一次性迁移脚本（migrate-*/reorganize-*/fix-flat-*/clean-redundant-*/scan-redundant/…
> 等）只存在于本地、从未进 Trilium；Trilium 侧无对应，勿用 sync 清单外文件操作 Trilium。

## 工作流注意事项

- **三步顺序固定**：先同步代码 → 再同步资源 → 再发布。改模板/脚本/任一 resource 后都要全部重跑。
- **改模板**：改的是 `theme/Wenxin-Theme.ejs` → 跑 `sync-via-cli.js`（模板是它同步的 4 个之一）→ 发布。
- **改 CSS/JS**：改 `theme/css/**` 或 `theme/js/**` → 跑 `sync-resources.js` → 发布。
- **发布是整树重建**：手动放的 `.nojekyll`/`CNAME` 会被清掉；`.nojekyll` 由发布器生成，
  `CNAME` 由 `CUSTOM_DOMAIN` 每次生成并带上。
- **资源缓存版本**：`/assets/<id>.css|js` 自动带 `?v=内容哈希`，内容变 URL 变，刷新即生效，无需清缓存。
- **字体**走 jsDelivr CDN，靠 `FONT_NOTE_IDS` 显式打包为 `/assets/<id>.woff2`。
- **发布后 CDN 有短暂滞后**：刚 push 完抓线上可能仍是旧内容（如 CSS 顺序、favicon），
  等 1–2 分钟再验证；或直接用 GitHub API 读仓库文件做权威校验。

## 易错点清单（实战踩过）

1. **CSS HTML 化污染**：ETAPI 存 `text/css` 时转义，直接读回会坏 → 必须用 `sync-resources.js` 强制 set-content。
2. **首行 BOM/换行**破坏 CSS `@charset` → 发布时需清洗。
3. **模板双份**：`theme/Wenxin-Theme.ejs`（本地）与 Trilium 代码笔记是两份，改模板忘了 sync 就会新旧混排。
4. **自定义域名**：CNAME 必须由发布器每次带着写，手动放会被清；DNS/HTTPS 按 README「自定义域名」顺序配。
5. **路径约定**：脚本用相对路径 `path.join(__dirname,'..','..','trilium.exe')`，别回退回绝对盘符路径
   （会造成换机器/移动目录就挂）。
6. **搜索框样式易丢**：搜索下拉框样式在 `theme/css/pages/archive.css` 末尾；若线上搜索框塌陷，
   先检查该文件是否被同步（曾因迁移遗漏缺失）。
7. **★ CSS 加载顺序（重要，踩过大坑）**：`shareCss` 关系顺序 = 线上 `<link>` 顺序；
   同特异性选择器下**后加载者胜**。`responsive.css` 必须排在所有页面 CSS（layout.css 等）**之后**，
   否则移动端 `1fr` 单列会被 layout 的 `280px 1fr` 双列覆盖 → 手机上内容被挤进 ~60px 窄列，
   表现是「首页/分类/关于没有内容」。当前 `shareCss` 关系已强制 responsive.css 排最后。
   若重建 relation 顺序，务必保持该次序。
8. **RSS `atom:link` self 指向 `/rss.xml`（2026-09-20 改为取 `#RSSLink` 字面值）**：
   模板现在直接取内容根 `#RSSLink`（`https://photonsea.cn/rss.xml`），没配才退回
   「基址 + RSS 笔记别名」。不要让它落到 RSS 笔记页（`/rss/`）。
9. **favicon 方案**：当前为 φ（光子符号）变形 = 光柱 + 海浪曲线，**透明底**；
   文件头部注释内列了 5 个配色（C1 翡翠绿 / C2 暖橙 / C3 胭脂红 / C4 青瓷墨绿 / C5 青靛，当前启用 C5 `#1e3a8a`）。
   换色只改 `<g color>` 一行，然后 sync-resources + 发布。
10. **share 与项目无关**：本项目不依赖 Trilium 的 `/share/` 分享层，文档中不要写
    「抓取 share 页」「推完可关闭 share」这类表述。
11. **RSS 链接别落到 `/rss/`（2026-09-04 修过）**：RSS 笔记只输出 `/rss.xml`、**不生成页面页**，
    所以 `/rss/` 必然 404；而 rewriteText 有「去掉 `/share/` 段」的通用规则，会把
    `https://<域名>/share/rss` 改写成 `https://<域名>/rss/` → 侧栏 RSS 图标点开就是 404。
    两道防线：① 容器属性 `RSSLink` 直接填 `https://<域名>/rss.xml`（不要带 `/share/`）；
    ② `publisher.js` 的 rewriteText 已加 RSS 特例，相对 `./<rssAlias>` 与 `/share/<rssAlias>`
    一律改写为 `/rss.xml`。排查：抓线上首页 `grep -oiE 'href="[^"]*rss[^"]*"'` 看实际指向。
    附主要页面真实路径：`/home/` `/category/` `/about/` `/rss.xml`（`/cat/` 是 test 的 mock 路径，线上无）。
12. **RSS 文件首字节必须是 `<?xml ...?>`（2026-09-04 修过）**：XML 规范要求 XML 声明在文件首字节（前不可有空白/换行/BOM），否则阅读器报"XML 或文本声明不在实体的开头"。`publisher.js` 的 `ejsRender` 注释虽声明支持 `_%>` 空白控制标记，但仅做了字符串归一、未真正实现 EJS 标准的"trim 后续换行"。两道防线：① 模板头部公共代码块结束的 `%>` 改成 `_%>`（消掉 28 行后面那个换行）；② `ejsRender` 把 `_%>\r?\n` 真正 trim 掉（消掉 46 行后面那个换行）。修完用 `head -1` 验证仓库 rss.xml 首行确为 `<?xml ...?>`。
13. **RSS 混入非 text 笔记 / `[object Object]` / 末尾 `</html>`（2026-09-04 修过）**：三个叠加问题导致 RSS 阅读器报"格式不佳,行 320,列 2"。① `local/mock-publish.js` 的 `cli()` 对 get-content 输出也做 JSON.parse——mindMap/JSON 笔记正文本身就是合法 JSON,parse 成对象后 `String()` 变 `[object Object]`。修复:raw 模式直接返回 `r.stdout` 不 parse。② mindMap 笔记(挂在 text 文章下)自带空 date 标签被误收为独立文章,发布成坏页面且进 RSS。修复:删该笔记 date 标签(`attributes delete <attributeId>`)。③ 模板 `</html>` 在 `<% } %>`(if/else 闭合)之后,导致 RSS 分支也输出它——HTML 页面的 `</html>` 必须放进 else 分支内。排查思路:非 text 类型 + date 为空的笔记只可能有极少数(`notes get` 看 type/mime),内容坏先查 getContent 链路是否被 parse。

14. **上游改模板 ≠ 本地生效（★ 2026-09-20）**：`theme/` 是 `../wenxin-theme` 的副本 + 本地补丁。
    直接把上游文件拷过来会把 7 处补丁冲掉（RSS 又指回 `/rss/`、导航顺序丢失、首页又只看本页子孙、
    `og:site_name` 变成「Wenxin-publisher」）。固定顺序见「上游主题跟踪与本地补丁」章节。
15. **页面角色是标签优先**：模板 / publisher / check-config 都按 `#isHome`/`#isCategory`/`#isAbout` 判定，
    标题只是兜底。先补标签再改标题，否则页面会掉进 default 分支。
16. **非文章笔记也会出页面**：除文章外，可见树里每个笔记都会生成 `/<shareAlias>/index.html`
    （上游分享层也是每篇笔记都出页）。所以新增代码/资源分区时务必打 `#shareHiddenFromTree`，
    否则 js/css 代码笔记会被发布成页面。学科容器这类空容器页只有标题（默认分支），属预期。
17. **绝对地址来源（RSS item / `og:url` / `og:image`）**：模板优先用发布器注入的 `siteBase`
    （由 `CUSTOM_DOMAIN` / `PAGES_BASE` 生成），其次 `#RSSLink` 的目录部分。换域名只需改
    `CUSTOM_DOMAIN` + `#RSSLink`，模板里不再有硬编码域名。`#date` 是无时区墙上时间，
    feed 的 `pubDate` 用 `#rssTimezone`（默认 +0800）拼偏移 —— 不要改回 `new Date()+getUTC*`（会漂 8 小时）。

## 排查方法（线上问题定位顺序）

1. **先确认 HTML 里有内容**：抓线上页面（curl/Node https），看 `<main>` 是否包含文章/正文。
   没内容 → 构建/发布问题；有内容 → 样式/JS 问题。
2. **查 CSS 是否隐藏目标元素**：遍历线上全部 `/assets/*.css`，找
   `display:none / opacity:0 / height:0 / visibility:hidden` 且选择器命中内容区。
3. **查 CSS 加载顺序**（层叠胜负）：从页面 `<link>` 顺序 + 各 noteId 标题映射（`trilium.exe notes get <id>`），
   检查 responsive/页面 CSS 的相对先后；同特异性冲突时后者胜。
4. **查 JS**：`prefers-reduced-motion`（0.01ms 动画不会停在透明态）、PJAX 换页逻辑、
   移动端 overlay 只存在于文章页分支。
5. 修完 → sync-resources（若改过资源）→ mock-publish → 等 1–2 分钟 → 线上抓取验证。

## 安全

- PAT 只授予目标仓库 `Contents: read & write`；token 优先存 Trilium 容器可继承 label `githubToken`,
  别硬编码进同步的代码笔记。
- 仓库目录里如出现 token，先撤销再轮换。
- ⚠️ `trilium.exe notes get <容器 id>` / 任何树导出都会把容器全部属性**明文**打出来
  （含 `githubToken=github_pat_…`）。输出里出现 `github_pat_` 就视为已泄露 → 立即在 GitHub
  撤销重建 PAT，再用 `attributes create --note <容器> --name githubToken --value <新>` 覆盖。
  （2026-09-20 再次在树导出里看到旧 token，仍未轮换）

## 不要做的事

- 不要改 Trilium 里的模板/资源当作源（本地才是源）。
- 不要在 Trilium Web 界面点「运行」当发布主路径（不可靠）。
- 不要把 CLI 路径改回绝对盘符（必须保持相对路径，见上方「路径约定」）。
- 不要臆测笔记树结构（如把「分类」画成「首页」的子节点）——直接用 `trilium.exe notes get` 看真实父子。
- 不要把上游主题文件手工三方合并进 `theme/` —— 整文件拷贝 + 重打本地补丁（`local/theme-drift.js` 会告诉你漏没漏）。
- 不要在没跑过 `local/test.js` + `local/preview-build.js` 的情况下直接 `mock-publish.js`（那会真实推送）。