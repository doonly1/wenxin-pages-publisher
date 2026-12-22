# Wenxin → GitHub Pages 发布器

在 **Trilium** 里直接操作即可发布：`publisher.js` 作为 Trilium 后端代码笔记运行，读取
`Wenxin-publisher` 容器下的笔记树 → 用 `Wenxin-Theme.ejs` 渲染页面 → 收集资源 → 经 GitHub API
整树推送到 GitHub Pages（`OWNER/REPO` 的 `main` 分支）。

> 日常使用全部在 Trilium 内完成，不需要本地脚本；本仓库只用于保存发布器代码与主题资源的版本。

## 日常发布（Trilium 内三步）

1. 在 `Wenxin-publisher` 容器下打开代码笔记 **`publisher.js`**（类型 `code`，mime 必须是
   `application/javascript;env=backend`，语言显示为 JavaScript Backend）。
2. 点击编辑器上方的 **▶ Execute** 运行。
3. 结果写入 `Wenxin-publisher` 下的 **发布日志** 笔记（✓ 发布完成 / ✗ 失败 + 完整输出）。
   同时会为本次发布创建一个新 commit；GitHub Pages 约 1–2 分钟后更新。

可选自检：先运行同级的 **`check-config.js`**，确认内容根、模板 noteId、GitHub Token 能正确解析。

`publisher.js` 每次执行只会发布一次（只保留了一个自动执行入口）。

## 首次配置（一次性）

### 1. 内容根与站点属性

`Wenxin-publisher` 容器本身就是内容根，站点级属性都挂在它上面：

| 属性 | 作用 |
|---|---|
| `siteName` / `siteDescription` / `siteKeywords` | 站点名、描述、关键词 |
| `RSSLink` | 站点绝对地址来源（如 `https://你的域名/rss.xml`） |
| `shareCss` / `shareJs`（关系） | 主题 CSS / JS 资源笔记，顺序即 `<link>` 顺序 |
| `katexCSS` / `katexJS` / `prismCSS` / `prismJS` / `mathjax` / `twikoo` / `shareFavicon` | 对应资源 |
| `githubToken` | GitHub PAT（可继承标签，见下） |

### 2. GitHub Token

在容器上添加**可继承标签** `githubToken`，值填 fine-grained PAT（仅授予目标仓库
**Contents: read & write** 权限）。如需在笔记顶部出现输入框，再加属性定义：

```
label:githubToken = promoted,alias=GitHub Token,single,text
```

`publisher.js` 解析 token 的顺序：`GITHUB_TOKEN` 常量 > 容器 `githubToken` 标签 > 私密笔记 noteId。
建议只放在标签里，不要写进 `publisher.js`（避免随代码同步扩散）。

### 3. publisher.js 顶部常量

| 常量 | 说明 |
|---|---|
| `TEMPLATE_NOTE_ID` | 渲染模板 `Wenxin-Theme.ejs` 代码笔记的 noteId（在 Trilium 中复制该笔记 ID 填入） |
| `ROOT_NOTE_ID` | 留空则自动定位 `Wenxin-publisher` 容器 |
| `OWNER` / `REPO` / `BRANCH` | GitHub 账号 / 仓库 / 分支（如 `username/username.github.io@main`） |
| `PAGES_BASE` | Pages 根地址 |
| `CUSTOM_DOMAIN` | 自定义域名，留空不启用；非空自动写仓库 `CNAME` 并改写绝对链接 |
| `OLD_DOMAIN` | 模板里硬编码的旧域名，会被替换为当前站点地址 |
| `FONT_NOTE_IDS` | 需要显式打包为 `/assets/<id>.woff2` 的字体笔记 noteId |

### 4. GitHub 仓库与 Pages

- 仓库新建为空即可；Pages 源设为 `main` 分支 `/`（root）。
- 发布器把资源与页面写成根路径绝对链接（`/assets/...`、`/post1/`），所以 Pages 必须位于
  **域名根路径**：用户页仓库 `username.github.io` 或绑定自定义域名；项目页（`/repo/`）会失效。
- 发布是**整树重建**：每次推送会覆盖仓库全部内容，手放的 `.nojekyll`、`CNAME` 会被清掉
  （两者都由发布器自动生成）。

## 内容树规则

```
Wenxin-publisher                     ← 内容根（容器本身，站点属性 + githubToken 都在这里）
├── 首页        #isHome      alias=home    → /（与 /home/）
├── 分类        #isCategory  alias=category → /category/
├── 关于        #isAbout     alias=about   → /about/
│   ├── RSS     #isRSS       alias=rss     → /rss.xml（不出页面页）
│   └── Now                                → /now/
├── publisher                              ← 代码笔记（shareHiddenFromTree）
└── Wenxin-Theme                           ← 主题资源（shareHiddenFromTree）
```

- **页面角色**：标签优先、标题兜底（`#isHome` / `#isCategory` / `#isAbout` / `#isRSS`）。
  打了标签后改标题不会把页面变成空白页。
- **导航角色必须在容器的直接子级**：首页 / 分类 / 关于 必须直接挂在 `Wenxin-publisher` 下；
  RSS 等非导航角色可以挂在子树里。
- **文章**：带 `#date` 标签的笔记；日期按无时区墙上时间处理，RSS 用 `#rssTimezone`（默认 `+0800`）。
- **路径**：`shareAlias` > `shareId` > `noteId`；同一路径只生成一次，**先入者胜**（角色页优先）。
- **非文章笔记**：`text/html` 的笔记也会出页（标题 + 正文）；mindMap / markdown / code / 图片跳过。
- **隐藏**：`shareHiddenFromTree` 让整棵子树不参与构建（`publisher`、`Wenxin-Theme` 必须带）。
- **绝对地址**：优先取 `publisher.js` 注入的 `siteBase`（由 `CUSTOM_DOMAIN` / `PAGES_BASE` 生成），
  其次 `#RSSLink`；`atom:link self` 直接取 `#RSSLink`。

## 自定义域名（可选）

`CUSTOM_DOMAIN` 留空 = 继续用 `PAGES_BASE`。非空时发布会：

1. 在仓库根写入 `/CNAME`（整树重建也不会丢）；
2. 页面内绝对链接改用 `https://<CUSTOM_DOMAIN>`。

启用顺序：先在 DNS 配好解析（子域 CNAME → `username.github.io`，根域 A 记录）→ 填
`CUSTOM_DOMAIN` → 在 Trilium 点一次发布（仓库出现 `CNAME`）→ 仓库 Settings → Pages →
Custom domain 填同域名 → Save → 勾 Enforce HTTPS。

## 注意事项

- **资源缓存**：发布器给 `/assets/<id>.css|js` 链接自动加 `?v=内容哈希`，内容变 URL 变，无需清缓存。
- **页面级 CSS 必须带 `body.page-X` 限定**：发布器把全部 CSS 通过 `<link>` 打进每一个页面，
  不加限定会污染全站（`error.css` 的 `.sidebar { display:none }` 就曾把全站侧栏隐藏）。
- **CSS 加载顺序**：`shareCss` 关系顺序即 `<link>` 顺序，后加载者胜；`responsive.css` 必须在
  所有页面 CSS 之后，否则移动端布局会被覆盖。
- **`new Function` / `https`**：渲染器用 `new Function` 编译模板，推送用 `https`（不可用时回退 `fetch`）。
- **发布失败**：先看「发布日志」笔记里的报错；常见原因是 token 权限不足、内容树角色标签缺失、
  模板 noteId 失效。
