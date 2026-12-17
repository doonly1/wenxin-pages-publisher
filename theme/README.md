# Wenxin Theme for Trilium Notes

基于 Trilium Notes **独立 Share** 机制的极简中文博客主题，由 Hugo 主题「文心 (Wenxin)」移植而来。

追求极简阅读体验：中文优先排版、自动暗色模式、自托管字体、PJAX 无刷新导航、分层强调。

## 特性

- 📖 **极简阅读排版** — 中文优先，衬线正文 + 无衬线标题，行宽克制
- 🌗 **自动暗色模式** — 跟随系统 `prefers-color-scheme`，无需手动切换
- 🔤 **自托管字体** — Lora / EB Garamond / JetBrains Mono，全部本地加载无外部请求
- ⚡ **PJAX 无刷新导航** — 页面切换不闪烁，带进度条与过渡动画
- 🖱️ **Lenis 平滑滚动** — 桌面端丝滑滚动，触摸设备自动跳过
- 📑 **文章大纲** — 右侧栏目录树 + 滚动高亮 + 移动端抽屉
- 🎨 **代码高亮** — Prism.js，自动跟随暗色模式
- ➗ **数学公式** — KaTeX 支持（自托管，按需加载，无境外请求）
- 💬 **评论系统** — Twikoo 支持（可选）
- 📱 **移动端适配** — 单列布局，侧栏退化为顶部导航

## 目录结构

```
wenxin-theme/
├── Wenxin-Theme.ejs        # Trilium Share 主模板（EJS）
├── css/                    # 样式（逐个上传为 Trilium code 笔记）
│   ├── variables.css       # 设计令牌（颜色/字体/间距）
│   ├── theme.css           # 暗色模式 override
│   ├── reset.css           # CSS reset
│   ├── fonts.css           # @font-face 声明
│   ├── layout.css          # 页面布局
│   ├── sidebar.css         # 侧边栏
│   ├── animations.css      # 关键帧动画
│   ├── a11y.css            # 无障碍（减少动效/高对比度适配）
│   ├── responsive.css      # 响应式断点
│   ├── print.css           # 打印样式
│   ├── lenis.css           # Lenis 平滑滚动
│   ├── outline.css         # 文章大纲 + 移动端浮层
│   ├── custom.css          # 用户自定义覆盖 hook
│   ├── phosphor.css        # Phosphor 图标（第三方）
│   ├── prism.css           # 代码高亮
│   └── pages/              # 页面级样式（首页/文章/归档/关于/404）
├── js/                     # 脚本（逐个上传为 Trilium code 笔记）
│   ├── pjax.js             # PJAX 无刷新导航
│   ├── lenis.min.js        # Lenis 库（第三方）
│   ├── lenis-init.js       # Lenis 初始化
│   ├── browser-check.js    # 浏览器兼容检测
│   ├── outline.js          # 大纲生成 + 滚动监听
│   ├── custom.js           # 用户自定义脚本 hook
│   ├── prism.js            # Prism 代码高亮
│   ├── mathjax.js          # 数学公式渲染（KaTeX 自托管替代）
│   └── twikoo.js           # 评论系统
├── katex/                  # KaTeX 0.18.1 自托管资源（上传为 Trilium code/file 笔记）
│   ├── katex.selfhost.min.css  # 改写版（字体路径指向 api/notes/<id>/download，实际使用）
│   ├── katex.min.css       # 原始版（上游 npm）
│   ├── katex.min.js        # 渲染引擎
│   ├── auto-render.min.js  # 自动渲染
│   └── fonts/              # 20× woff2 数学字体
└── fonts/                  # 自托管字体（woff2）
    ├── lora/               # Lora（标题衬线）
    ├── eb-garamond/        # EB Garamond（正文衬线）
    ├── jetbrains-mono/     # JetBrains Mono（代码）
    └── Phosphor.woff2      # Phosphor 图标字体
```

## 部署到 Trilium

### 1. 下载release中的.zip

### 2. 导入到Trilium

在Trilium Notes页面，右键左侧树导航，导入到笔记（取消勾选安全导入）。

导入后的结构：

```
Wenxin-Notes (根笔记，启用分享)
├── 首页          ← 文章列表页（年份分组，渲染首页下文章）
├── 分类          ← 分类页（渲染根笔记下文章）
├── 关于          ← 关于页
├── Wenxin-Theme  ← 主题资源目录（CSS/Fonts/JS/KaTeX）
└── 文章          ← 文章笔记
```

### 3. 文章属性

发布文章笔记设置以下示例标签：

| 标签 | 类型 | 说明 | 示例 |
|------|------|------|------|
| `date` | label, datetime | 发表日期（排序依据） | `2026-07-30T10:00` |
| `author` | label | 作者（缺省取 bloggerName） | `博主` |
| `tag` | label, multi | 文章标签 | `Trilium` |
| `summary` | label | SEO 摘要 | `文章摘要...` |
| `showComments` | label, boolean | 覆盖站点评论开关 | `false` |
| `shareAlias` | label | 自定义分享链接 | `my-post` |

### 4. 站点属性（根笔记）

根笔记上的标签决定站点与 RSS 的元信息，**全部可选**：

| 标签 | 类型 | 说明 | 示例 |
|------|------|------|------|
| `siteName` | label | 站点名（缺省取根笔记标题） | `蜗牛` |
| `siteDescription` | label | 站点描述（SEO + RSS 的 channel description） | `基于 Trilium Notes 的极简阅读站点` |
| `bloggerName` | label | 博主署名（文章没有 `author` 时用它） | `doonly1` |
| `RSSLink` | label | RSS 的**绝对地址**，feed 内的链接由它推导（取目录部分）。不设则回退相对路径 `/share/` | `https://example.com/share/rss` |
| `rssTimezone` | label | feed 的时间偏移，默认 `+0800`（`date` 存的是不带时区的墙上时间，必须声明偏移阅读器才不会猜错） | `+08:00` |
| `authorEmail` | label | 设了就按 RSS 2.0 规范输出 `邮箱 (署名)`（用于 `author` / `managingEditor`）；**不设则完全不发 `<author>`**，署名只走 `<dc:creator>`（RSS 规定 `author` 的值必须是邮箱，塞纯名字会被校验器判错） | `i@example.com` |

## 自定义

- **样式覆盖**：编辑 `css/custom.css`（最后加载，优先级最高）
- **脚本扩展**：编辑 `js/custom.js`，可监听 PJAX 事件 `pjax:complete` 等做页面切换后处理
- **配色调整**：修改 `css/variables.css` 中的设计令牌即可全局换肤

### 自托管外部资源（利于网安备案）

主题默认不引用任何境外资源，相关资源改由 Trilium 本地代码笔记提供：

| 功能 | 配置方式 | 说明 |
|------|----------|------|
| **KaTeX 数学公式** | 根笔记建关系 `katexCSS` → katex.selfhost.min.css、`katexJS` → katex.min.js、`katexJS` → auto-render.min.js（按顺序）；资源放 Wenxin-Theme 下的 KaTeX 容器 | 文章带 `mathjax` 标签时才加载；本地 `katex/` 目录含完整资源与改写版 CSS，20 个 woff2 字体上传为 file 笔记 |
| **Umami 统计** | 根笔记设标签 `umamiId`（网站 ID）；可选 `umamiSrc`（脚本地址，默认 `/umami/script.js`） | 自托管 Umami 时数据不出境；不设 `umamiId` 则不加载任何统计 |

> 注：评论（Twikoo）、代码高亮（Prism）同样通过本地代码笔记关系加载，无外部 CDN 请求。

## 致谢

- 主题设计移植自 Zopiya 的 文心 (Wenxin) Hugo 主题
- 图标来自 [Phosphor Icons](https://phosphoricons.com/)
- 平滑滚动 [Lenis](https://github.com/darkroomengineering/lenis) · 代码高亮 [Prism.js](https://prismjs.com/) · 数学公式 [KaTeX](https://katex.org/) · 评论 [Twikoo](https://twikoo.js.org/)

## License

MIT
