# Wenxin → GitHub Pages 发布器（方案 B：数据驱动）

把 **Wenxin Trilium 主题** 部署到 GitHub Pages 的方案 B 实现：
构建数据直接从 Trilium **后端代码笔记**读取笔记树（不依赖公开的 `/share/` 分享层）、用 EJS 模板渲染、
递归收集资源、改写路径，再经 GitHub API 推送到 Pages 分支。

> 与「让 Pages 运行时拉数据」或「GitHub Actions 拉 ETAPI」不同，这里 Trilium 同时充当
> CMS 和构建/部署器，GitHub 只做静态文件仓库 + Pages 托管。

## 目录结构

```
wenxin-pages-publisher/                  ← 镜像 Trilium 的 Wenxin-publisher 容器
├── publisher/              # ★ 发布器代码（镜像 Trilium publisher/ 节点，本地 = source of truth）
│   ├── publisher.js        #    自包含 Trilium 后端代码笔记（也是本地可 require 的模块）
│   ├── check-config.js     #    配置自检代码笔记（运行 publisher 前先跑）
│   └── config.example.js   #    配置样例（对照填写进 publisher.js 顶部）
├── theme/                  # ★ Wenxin 主题资源副本（镜像 Trilium Wenxin-Theme/，本地 = source of truth）
│   ├── Wenxin-Theme.ejs    #    渲染模板（sync-via-cli 同步到 Trilium 的 8iWgg6amUrwm）
│   ├── css/ fonts/ js/ katex/ favicon.svg
├── sync/
│   └── sync-via-cli.js     # ★ 用 trilium.exe 同步 4 个运行时代码笔记
├── local/
│   ├── sync-resources.js   # ★ 强制同步 theme/css、theme/js 资源到 Trilium（防 CSS 被 HTML 化污染）
│   ├── preview-build.js    # ★ 安全预览：真实 Trilium 树 → buildSite → local/dist-preview/（不推送）
│   ├── mock-publish.js     # ★ 本地全链路发布：拉真实树 → buildSite → 真推 GitHub
│   ├── theme-drift.js      # ★ 跟踪上游 ../wenxin-theme 的改动（一致 / 已打补丁 / 待移植）
│   ├── tree-dump.js        # ★ 结构体检：导出笔记树 + 检查页面角色/重复别名/隐藏标记/#RSSLink
│   ├── mock-trilium.js     #    把真实笔记树 mock 成 Trilium 后端 note API（上面两个脚本共用）
│   └── test.js             # 交叉验证 ejs 渲染器（与官方 ejs 对比；产物写入 local/dist/）
├── node_modules/           # 仅本地交叉验证 ejs 用（gitignore，不发布）
├── package.json
└── README.md
```

`publisher/publisher.js` 不依赖任何第三方库：内含一个精简 EJS 渲染器（兼容 Trilium 的 `<%_`/`_%>`
空白标记），GitHub 推送用内置 `https`（不可用时回退全局 `fetch`）。

> **CLI 路径约定**：所有脚本用 **相对路径** 定位 `trilium.exe`（triliumnext-cli），即
> `path.join(__dirname, '..', '..', 'trilium.exe')` —— 要求 `trilium.exe` 位于**本项目上级目录**。
> 可用环境变量 `TRILIUM_BIN` / `TRILIUM_URL` 覆盖。
>
> **独立项目**：`theme/` 是本项目自带、自包含的主题资源副本，本地即权威来源
> （source of truth），不再依赖任何外部绝对路径。
>
> **上游关系**：`theme/` 来自同级仓库 `../wenxin-theme`（Wenxin Theme for Trilium Notes），
> 但带一组「发布器必须的本地补丁」（RSS 落 `/rss.xml`、导航固定顺序、字体走 CDN…）。
> 用 `node local/theme-drift.js` 跟踪上游改动，用「整文件拷贝 + 重打补丁」移植，
> 不要手工三方合并。补丁清单见 AGENTS.md「上游主题跟踪与本地补丁」。

## 内容树结构（独立）

发布器只读自己的**独立内容树**——容器 Wenxin-publisher 本身就是内容根，与任何个人笔记库无关：

```
Wenxin-publisher                          ← ★ 内容根（容器本身，Web 界面挂 githubToken、
│                                            siteName、shareCss/shareJs、RSSLink 等站点属性）
├── 首页                                   ← 标题「首页」→ /
│   └── <文章 …>                            ← 带 date 标签的笔记（首页递归收集全部）
├── 分类                                   ← 标题「分类」→ /分类/
│   └── <分类笔记>                           ← 直接子文章归入该分类
├── 关于                                   ← 标题「关于」→ /关于/
│   ├── RSS                                ← 标题「RSS」→ /rss.xml
│   ├── Links
│   └── Eco
├── publisher/                             ← 代码笔记（sync-via-cli 同步维护）
│   ├── publisher.js
│   ├── check-config.js
│   └── config.example.js
└── Wenxin-Theme/                          ← 主题资源（本地 theme/ 同步维护）
    ├── Wenxin-Theme.ejs                   ← 渲染模板（TEMPLATE_NOTE_ID）
    └── css/ js/ favicon.svg/ katex.min.js
```

- 内容根定位：`ROOT_NOTE_ID` 直指容器 Wenxin-publisher（留空则自动定位；该容器即内容根）。

- **发布范围**：仅容器下的笔记参与构建；文章 = 带 `date` 标签；导航隐藏 = `shareHiddenFromTree`。

- **页面角色（标签优先、标题兜底）**：`#isHome` / `#isCategory` / `#isAbout` / `#isRSS`
  决定页面类型，没打标签时退回按标题（首页/分类/关于/RSS）匹配。打了标签后重命名笔记不会
  把页面静默变成空白页。模板、`publisher.js`、`check-config.js` 三处用的是同一套规则。

- **非文章也会出页面**：除文章外，可见树里的每个笔记都会生成 `/<shareAlias>/index.html`
  （模板 `about` / 默认分支渲染「标题 + 正文」），这样站内链接不会 404。三条约束：
  ① 只有 `mime=text/html` 的笔记才出页（mindMap / markdown / code / 图片会渲染成源码，跳过）；
  ② 代码 / 资源分区必须带 `shareHiddenFromTree`（整棵子树跳过）；
  ③ 同一路径（重复 `shareAlias` / 克隆笔记）只出一次，**先入者胜**且角色页优先。

- **导航角色必须在内容根的直接子级**：首页 / 分类 / 关于 的 `#isHome`/`#isCategory`/`#isAbout`
  笔记要挂在容器下（模板 `allChildren` 与 publisher `rootKids` 都只看这一层）；RSS 之类的
  非导航角色挂在子树里即可（`#isRSS` 即可，feed 输出 `/rss.xml`）。结构改过之后先跑
  `node local/tree-dump.js` 体检，它会指出「角色不在直接子级 / 重复别名 / 缺 #RSSLink」等问题。

- **站点绝对地址**：RSS item 链接、`og:url`、`og:image` 都用绝对地址，来源优先
  `publisher.js` 注入的 `siteBase`（由 `CUSTOM_DOMAIN` / `PAGES_BASE` 生成），其次根笔记
  `#RSSLink` 的目录部分；`atom:link self` 直接取 `#RSSLink` 字面值（`https://<域名>/rss.xml`）。

- `publisher/` 与 `Wenxin-Theme/` 是发布器自持的代码与资源，属项目自身结构，不影响「内容」语义。

## 工作原理

```
Trilium 后端代码笔记（publisher.js）
  ├─ locateSiteRoot() 定位内容根（容器 Wenxin-publisher），递归收集笔记树 + 预取正文
  ├─ 用 ejsRender 渲染 Wenxin-Theme.ejs（每篇一个 HTML）
  │     · note / subRoot 接口由代码内部 wrap() 提供（getVisibleChildNotes 等）
  │     · 页面角色按「标签优先（#isHome/#isCategory/#isAbout/#isRSS）、标题兜底」判定，
  │       文章 = #date；可见树里的非文章笔记也会出页面；RSS 单独渲染成 XML
  │     · 绝对地址由注入的 siteBase（CUSTOM_DOMAIN/PAGES_BASE）或 #RSSLink 推导
  ├─ 递归收集 api/notes/<id>/download 资源（CSS/JS/字体/图片/favicon），级联下载
  ├─ 改写：api/notes/<id>/download → /assets/<id>.<ext>
  │        ./<id> 页面链接 → /<id>/ ，硬编码旧域名 → PAGES_BASE
  ├─ 产物写入文件 Map：index.html / <id>/index.html / rss.xml / assets/* / .nojekyll
  └─ 经 GitHub Git Database API（blobs → tree → commit → ref）推送到 Pages 分支
```

## 在 Trilium 中使用（推荐：trilium.exe CLI 同步）

用社区 CLI 工具 `trilium.exe`（triliumnext-cli，底层走 ETAPI）把本地代码同步为代码笔记。
脚本已内置相对路径，**确保** **`trilium.exe`** **位于本项目上级目录**即可。认证方式二选一：

```bash
# 方式 A：密码登录（交互输入 Trilium 登录密码，自动获取 token 并保存到
#         C:\Users\User\.config\triliumnext-cli\config.json）
trilium.exe auth login --server https://你的域名

# 方式 B：直接用 ETAPI token 写配置文件（serverUrl 可带可不带 /etapi，CLI 自动补）
#   C:\Users\User\.config\triliumnext-cli\config.json:
#   { "serverUrl": "https://你的域名", "authToken": "<etapi-token>" }
#   或每次运行带环境变量 TRILIUM_URL / TRILIUM_TOKEN
```

### 发布工作流（两条同步通道 + 一次发布）

日常维护分三步，顺序固定：

1. **同步运行时代码笔记**（4 个：publisher.js / check-config.js / config.example.js / Wenxin-Theme.ejs）：

   ```bash
   node sync/sync-via-cli.js                      # 幂等，内容不一致才写入
   TRILIUM_DRY=1 node sync/sync-via-cli.js        # 先预览不写入
   ```
2. **同步 CSS/JS 资源笔记**（theme/css、theme/js 等，防 Trilium 把 text/css 存成 HTML 污染）：

   ```bash
   node local/sync-resources.js                   # 强制 set-content，保证 Trilium 永远是干净副本
   DRY=1 node local/sync-resources.js             # 只列差异不写入
   ```
3. **构建并发布到 GitHub**（拉服务器真实树 → buildSite → 真实推送 Pages 分支）：

   ```bash
   node local/mock-publish.js
   ```

要点：

- **分工明确**：EJS 模板和代码走 `sync-via-cli.js`，CSS/JS 资源走 `sync-resources.js`；两者互不替代。

- **两条发布路径**：本地 `node local/mock-publish.js`（真实推送）；或在 Trilium 打开 `publisher.js`
  代码笔记（JavaScript Backend）点 ▶ Execute（2026-12-15 起后端 API 修正后可正常发布，结果写入容器下的「发布日志」）。
  只想看效果先用 `node local/preview-build.js`（不推送）；**两种发布读的都是 Trilium 里的模板副本**，所以改完模板必须先 `sync-via-cli.js` 再发布。

- **改模板/样式前的第 0 步**：`node local/theme-drift.js` 看上游 `../wenxin-theme` 有没有新改动（详见「跟踪上游主题」）。

- 配置解析优先级：CLI 参数 `--server/--token` > 环境变量 `TRILIUM_URL/TRILIUM_TOKEN` > 配置文件 > 默认 `http://localhost:37740`；server URL 缺协议时默认 https，自动补 `/etapi` 后缀。

- 脚本在 root 子树内按标题 find-or-create 容器，子笔记用 `notes search --ancestor <id> --fast-search` 定位（ETAPI note 对象只返回 childNoteIds），内容不一致才写入。

> 注意：Trilium 侧可能被单独更新过（例如云端直接改过 `publisher.js`/`check-config.js`）。本地改动前先跑
> `TRILIUM_DRY=1 node sync/sync-via-cli.js` 看差异，确认方向再同步，避免用本地旧版覆盖线上修正。

### GitHub Token 配置（推荐：Wenxin-publisher 属性定义）

在容器笔记 **Wenxin-publisher** 上建立**可继承属性定义**（与主题里 `label:shareAlias` 等
同级），Web 界面笔记顶部会出现「GitHub Token」输入框，直接填 PAT 即可。

属性定义（一次性，格式同 `#label:shareAlias="promoted,alias=链接别名,single,text"`）：

```bash
trilium.exe attributes create --note TqVNTqpW78oI --type label \
  --name "label:githubToken" --value "promoted,alias=GitHub Token,single,text" --inheritable
```

填值（Web 界面在 Wenxin-publisher 顶部的 GitHub Token 框填，或 CLI）：

```bash
trilium.exe attributes create --note TqVNTqpW78oI --type label \
  --name githubToken --value <你的PAT>
```

解析优先级（`publisher/publisher.js` 顶部常量）：`GITHUB_TOKEN` 字符串 > Wenxin-publisher 的
`GITHUB_TOKEN_LABEL` 继承属性（默认名 `githubToken`）> `GITHUB_TOKEN_NOTE_ID` 私密笔记。
fine-grained PAT 仅授予目标仓库 **Contents: read & write**。

## 在 Trilium 中使用（手动粘贴）

> 说明：以下为最原始的手动方式，仅供无 CLI 环境时参考；**推荐使用上文的 CLI 同步 + mock-publish**。

1. **准备模板笔记**：确认 `Wenxin-Theme.ejs` 已作为代码笔记存在，记下其 noteId（填 `TEMPLATE_NOTE_ID`，当前为 `8iWgg6amUrwm`）。
2. **记下根笔记 noteId**：容器 Wenxin-publisher 即内容根（填 `ROOT_NOTE_ID`，或留空自动定位）。
3. **GitHub Token（推荐）**：给 Wenxin-publisher 容器打继承属性 `githubToken=<PAT>`（见上文）；
   也可把 token 字符串填进 `GITHUB_TOKEN`（注意别泄露），或用私密笔记 noteId 填 `GITHUB_TOKEN_NOTE_ID`。
4. **新建发布笔记**：新建「代码」笔记（JavaScript），把 `publisher/publisher.js` 全文粘贴进去，
   修改顶部常量（`OWNER/REPO/BRANCH/PAGES_BASE/OLD_DOMAIN/CUSTOM_DOMAIN` 等）。记得把 mime 设为
   `application/javascript;env=backend` 才能被 Trilium 作为可执行后端脚本运行。
5. **运行笔记**：在 Trilium 中「运行」该代码笔记即触发发布（顶层含自动发布守卫）。发布日志写入
   Wenxin-publisher 下「发布日志」笔记。若「运行无 commit」，改走本地 `node local/mock-publish.js`。

## 自定义域名（CUSTOM\_DOMAIN，可选）

`publisher/publisher.js` 顶部 `CUSTOM_DOMAIN` 留空 = 不启用（继续用 `PAGES_BASE`）。非空时发布会自动：

1. 在仓库根写入 `/CNAME` —— 发布器是**整树重建**，手动放置的 CNAME 会被清掉，必须由发布器每次带上；
2. 页面内绝对链接基址改用 `https://<CUSTOM_DOMAIN>`，不再绕 github.io。

启用顺序：先在 DNS 配好（子域 CNAME → `username.github.io` / 根域 4 条 A `185.199.108~111.153`）
→ 填 `CUSTOM_DOMAIN` → 发布一次（仓库出现 CNAME）→ Settings → Pages → Custom domain 填同域名 → Save
→ 勾 Enforce HTTPS。GitHub 会在 DNS 生效后数分钟自动签发证书。

## 资源缓存版本号（自动）

发布器为每个页面/rss.xml 内的 `/assets/<id>.css|js` 引用追加 `?v=内容哈希`：CSS/JS 内容一变 URL 即变，
发布后普通刷新即可生效，避开浏览器/CDN 强缓存。字体走 jsDelivr CDN，配合 `FONT_NOTE_IDS` 显式打包为
`/assets/<id>.woff2`。

## GitHub 侧配置

- **仓库**：新建空仓库（或专用仓库）。

- **Pages 源**：Settings → Pages → 由 `BRANCH` 分支的 `/`（root）提供。

- **PAT 权限**：fine-grained token，仅授予该仓库的 **Contents: read & write**。

- **部署位置（重要）**：当前实现把资源与页面写成**根路径**绝对链接（`/assets/...`、`/post1/`），
  因此 Pages 必须位于**域名根路径**——即 `username.github.io` 用户/组织页，或绑定**自定义域名**。
  项目页（`username.github.io/repo/`）会因 `/assets` 路径而失效；若要支持项目页，需要注入
  `<base href>` 并全部改相对路径（后续可扩展）。

## 跟踪上游主题（`../wenxin-theme`）

`theme/` 是同级 git 仓库 `../wenxin-theme` 的副本 + **发布器本地补丁**。上游一直在动
（相关阅读、标签篇数、RSS 署名/时区、OG 卡片、页面角色标签…），用漂移脚本跟踪：

```bash
node local/theme-drift.js            # 摘要：与上游一致 / 已打补丁（行数吻合）/ 需要移植
node local/theme-drift.js --diff     # 额外把差异 diff 写进 .workbuddy/theme-drift/
node local/theme-drift.js --strict   # 存在「真实漂移」时 exit 1（可做发布前置检查）
```

输出分四类：✓ 一致、◆ 已知本地补丁（行数与清单吻合 = 上游没动它；不吻合 = 上游同期也改了这里）、
✘ 真实漂移（清单外文件有差异 / 上游新增文件）、ℹ 本地专有文件（如 `favicon.svg`）。
脚本同时打印上游工作区的未提交改动与 HEAD，便于判断「上游还有没落地的改动」。

移植流程：**拷贝上游整文件 → 重打补丁 → `test.js` → `preview-build.js` → 同步 → 发布**。

## 本地验证（无需 Trilium / GitHub）

```bash
npm install ejs                              # 仅用于与官方 ejs 交叉验证渲染器
node local/test.js                           # 纯本地：渲染器对比 + 产物断言（含相关阅读/RSS/OG）
node local/preview-build.js                  # 真实 Trilium 树 + 本地模板 → local/dist-preview/
node local/preview-build.js --tpl=trilium    # 用 Trilium 里的模板副本（发布真正读的那份）
```

`test.js` 会：① 用 mock 笔记树 + 真实 `Wenxin-Theme.ejs`，对比本项目 `ejsRender` 与官方 `ejs`
输出**完全一致**（注入 / 不注入 `siteBase` 两条基址路径都测）；② 跑完整 `buildSite`，断言
产物含 `index.html`、各页面、`rss.xml`、级联资源、`.nojekyll`，且 `api/notes/` 已完全改写、
旧域名已替换、相关阅读/标签角标/og:url 绝对地址/RSS 首字节与绝对链接都符合预期。

`preview-build.js` 是**不推送**的真实树预览（`mock-publish.js` 会真实推送），改模板/样式后先跑它。

## 已知约束 / 坑

- **根路径部署**：如上，需用户页或自定义域名。

- **`new Function`**：`ejsRender` 用 `new Function` 编译模板，Trilium 后端脚本通常允许；
  若被沙箱禁止则整体不可用（官方 ejs 同理）。

- **`require('https')`**：若 Trilium 禁止，自动回退 `fetch`（Node 18+）。

- **CSS 被 HTML 化污染（重要）**：Trilium/ETAPI 会把 `text/css` 内容存成 HTML 转义，直接读回
  会损坏 CSS → 这就是必须用 `local/sync-resources.js` 强制 `set-content` 的原因；不要只依赖手动改。

- **首行 BOM/换行**：CSS 笔记内容首行带 BOM 会破坏 `@charset`，发布时需清洗。

- **整树重建 + CNAME**：发布器每次重写整个仓库，手动放的 `.nojekyll`/`CNAME` 会被清掉
  （`.nojekyll` 由发布器生成，`CNAME` 由 `CUSTOM_DOMAIN` 生成，见上文）。

- **模板双份陷阱**：`Wenxin-Theme.ejs` 在 theme/（本地源）和 Trilium 代码笔记各一份，
  二者必须同步；`TEMPLATE_NOTE_ID`（`8iWgg6amUrwm`）指向 Trilium 那份，改模板记得先 `sync-via-cli.js`。

- **页面级 CSS 必须带 `body.page-X` 限定**：发布器把**全部** CSS 通过 `<link>` 打进**每个**页面
  （不像上游分享层按页组装）。`error.css` 里的 `.sidebar { display:none }` 就曾因此把全站侧栏隐藏 ——
  只看清单文件（如 `error.css`/`post.css`）里的规则有没有限定。上游新增页面级 CSS 时尤其要检查。

- **搜索框样式易丢**：搜索下拉框样式在 `theme/css/pages/archive.css` 末尾；若线上搜索框塌陷，
  先检查该文件是否被同步（曾因迁移遗漏缺失）。

- **shareId 作路径**：页面路径用 `shareAlias || shareId || noteId`。关掉 share 后 `shareId`
  仍保留在笔记上，链接不会变；未来若需要可改用 `noteId`。

- **资源图**：模板里引用到的所有 `api/notes/<id>/download`（含 CSS 内字体、文章内图片）都会被
  递归下载；若某资源未通过 relation/CSS/HTML 暴露，则不会被打包。

## 与方案 A 对比

| <br /> | 方案 B（本实现）              | 方案 A（GitHub Actions + ETAPI） |
| ------ | ---------------------- | ---------------------------- |
| 数据源    | Trilium 后端 API（直接）     | Trilium ETAPI（HTTP）          |
| 构建位置   | Trilium 主机             | GitHub CI                    |
| 密钥     | 留 Trilium（私密笔记）        | 存 GitHub Secrets             |
| 依赖     | 无第三方库                  | 需 ejs + ETAPI 客户端            |
| 要求     | Trilium 在线且能出网到 GitHub | 无需 Trilium 在线                |
| 体验     | 写完在 Trilium 点一下运行即上线   | push 代码后自动构建                 |

