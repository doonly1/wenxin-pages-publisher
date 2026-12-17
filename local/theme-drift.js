/*
 * local/theme-drift.js —— 跟踪上游主题仓库（../wenxin-theme）与本地 theme/ 的差异
 * ------------------------------------------------------------
 * 背景：theme/ 是 ../wenxin-theme（Wenxin Theme for Trilium Notes，git 仓库）的副本，
 * 但带着一组**发布器必须的本地补丁**（字体走 CDN、RSS 落 /rss.xml、导航固定顺序…）。
 * 上游一直在动，光靠人肉比对很容易漏掉新功能。本脚本把差异分成三类：
 *
 *   ✓ 一致            —— 不需要动作
 *   ◆ 已知本地补丁     —— 差异行数与清单一致 → 上游没动它；行数变了 → 上游同期也改了这里，
 *                        需要人工核对 diff（脚本会指出）
 *   ✘ 真实漂移        —— 清单外的文件出现差异 / 上游新增文件 → 需要移植或补进清单
 *
 * 用法：
 *   node local/theme-drift.js              # 摘要
 *   node local/theme-drift.js --diff       # 同时把每个差异文件的 unified diff 写盘
 *                                          #   → .workbuddy/theme-drift/<file>.diff
 *   node local/theme-drift.js --strict     # 存在「真实漂移」时 exit 1（可挂进发布前置检查）
 *
 * 只读：不修改任何主题文件。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const UP = path.resolve(__dirname, '..', '..', 'wenxin-theme');
const LO = path.resolve(__dirname, '..', 'theme');
const REPORT_DIR = path.resolve(__dirname, '..', '.workbuddy', 'theme-drift');

const args = process.argv.slice(2);
const WANT_DIFF = args.includes('--diff');
const STRICT = args.includes('--strict');

/* 只比主题文件：上游仓库里的仓库级文件（AGENTS.md/.gitignore/package*.json/LICENSE）不算 */
const IGNORE = new Set(['.git', '.gitignore', 'AGENTS.md', 'CLAUDE.md', 'node_modules',
  'package.json', 'package-lock.json', 'LICENSE', '.workbuddy', 'css/vendor']);

/*
 * 本地补丁清单：path → { why, localOnly, upstreamOnly, note }
 *   localOnly    = 本地相对上游多出来的行数（补丁本体）
 *   upstreamOnly = 本地补丁替换掉的上游行数（含被整段替换的代码）
 * 行数用「行多重集差」计算（同一行出现次数之差），对纯重排/缩进不敏感。
 * 行数一旦对不上，说明上游同周期也改了该文件 —— 这时必须人工核对（脚本会提示）。
 */
const PATCHES = {
  'Wenxin-Theme.ejs': {
    localOnly: 33, upstreamOnly: 27,
    why: '7 处发布器适配：导航固定顺序、resolveSiteBase（siteBase 注入优先）、RSS 基址/reself 落 /rss.xml、og:site_name 用 #siteName、首页=全站文章（排除「关于」子树）',
    note: '移植上游模板改动后必须重打这 7 处补丁（模板是整文件替换的）',
  },
  'css/fonts.css': {
    localOnly: 5, upstreamOnly: 5,
    why: '6 条 @font-face 的 src 改为 jsDelivr 绝对地址（/assets/<noteId>.woff2）；上游用 Trilium 的 ../../../api/notes/<id>/download',
    note: '上游新增字体面时，本地要同步补一条 face 并把 woff2 noteId 加进 publisher.js 的 FONT_NOTE_IDS',
  },
  'css/phosphor.css': {
    localOnly: 1, upstreamOnly: 1,
    why: 'Phosphor 图标字体 src 改为 jsDelivr 绝对地址',
    note: '同上',
  },
  'css/pages/error.css': {
    localOnly: 4, upstreamOnly: 2,
    why: '.page-layout / .sidebar 规则加 body.page-error 限定 —— 发布器把所有 CSS 打给每个页面，不限定会污染首页（曾真实发生：sidebar 整块 display:none）',
    note: '上游新增/改动任何「页面级」CSS 都要检查是否带 body.page-X 限定',
  },
  'css/pages/archive.css': {
    localOnly: 0, upstreamOnly: 8,
    why: '上游把同一条 margin-bottom 连写 3 次（4 处，共 8 行冗余），本地去重为 1 条',
    note: '纯冗余声明，渲染等价；上游若在此文件新增样式，请整体拷贝后再去重',
  },
};

const LOCAL_ONLY_FILES = { 'favicon.svg': '发布器专有：φ（光子符号）变形图标，透明底，上游仓库没有' };

/* ---------- 工具 ---------- */
const norm = (s) => s.replace(/\r\n/g, '\n');
const readText = (p) => norm(fs.readFileSync(p, 'utf8'));

function lineDiffSize(localText, upstreamText) {
  const multi = (s) => { const m = new Map(); for (const l of s.split('\n')) m.set(l, (m.get(l) || 0) + 1); return m; };
  const a = multi(localText), b = multi(upstreamText);
  let localOnly = 0, upstreamOnly = 0;
  for (const [l, c] of a) { const d = c - (b.get(l) || 0); if (d > 0) localOnly += d; }
  for (const [l, c] of b) { const d = c - (a.get(l) || 0); if (d > 0) upstreamOnly += d; }
  return { localOnly, upstreamOnly };
}

/* 列出两侧文件（相对路径，LF 统一） */
function listFiles(root, base) {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = path.relative(root, path.join(dir, e.name)).replace(/\\/g, '/');
      if (IGNORE.has(rel) || e.name === '.git') continue;
      if (e.isDirectory()) { if (!IGNORE.has(rel)) walk(path.join(dir, e.name)); }
      else out.push(rel);
    }
  })(base || root);
  return out;
}

function sh(cmd, cwd) {
  const r = spawnSync(cmd, { cwd, encoding: 'utf8', shell: true, maxBuffer: 32 * 1024 * 1024 });
  return r.status === 0 ? (r.stdout || '').trim() : '';
}

/* 上游最后一次改动日期（git，只对上提交过的文件有效） */
function upstreamLastCommit(rel) {
  return sh(`git log -1 --format=%ad --date=short -- "${rel}"`, UP);
}

/* ---------- 主流程 ---------- */
function main() {
  if (!fs.existsSync(UP)) {
    console.error('找不到上游主题目录: ' + UP);
    process.exit(2);
  }
  console.log('上游: ' + UP);
  console.log('本地: ' + LO + '\n');

  const upFiles = new Set(listFiles(UP));
  const loFiles = new Set(listFiles(LO));

  const upstreamStatus = sh('git status --short', UP);
  if (upstreamStatus) {
    console.log('⚠ 上游工作区有未提交改动（这些改动同样要移植）：');
    for (const l of upstreamStatus.split('\n')) console.log('   ' + l);
    console.log();
  }
  const headInfo = sh('git log -1 --format="%h %ad %s" --date=short', UP);
  if (headInfo) console.log('上游 HEAD: ' + headInfo + '\n');

  const same = [], patched = [], drift = [], newUp = [], localOnlyFiles = [];

  for (const rel of [...new Set([...upFiles, ...loFiles])].sort()) {
    const inUp = upFiles.has(rel), inLo = loFiles.has(rel);
    if (!inUp && inLo) { localOnlyFiles.push(rel); continue; }
    if (inUp && !inLo) { newUp.push(rel); continue; }

    const up = readText(path.join(UP, rel));
    const lo = readText(path.join(LO, rel));
    if (up === lo) { same.push(rel); continue; }

    const { localOnly, upstreamOnly } = lineDiffSize(lo, up);
    const spec = PATCHES[rel];
    const entry = { rel, localOnly, upstreamOnly, spec, date: upstreamLastCommit(rel) };
    if (spec && localOnly === spec.localOnly && upstreamOnly === spec.upstreamOnly) patched.push(entry);
    else drift.push(entry);
  }

  console.log('✓ 与上游一致: ' + same.length + ' 个文件');
  console.log();

  if (patched.length) {
    console.log('◆ 已知本地补丁，行数与清单吻合（上游未动）: ' + patched.length);
    for (const e of patched) console.log('   ' + e.rel + '  (+' + e.localOnly + '/-' + e.upstreamOnly + ')' + (e.date ? '  上游最后改动 ' + e.date : ''));
    console.log();
  }

  if (localOnlyFiles.length) {
    console.log('ℹ 本地专有文件（上游没有，属正常）:');
    for (const f of localOnlyFiles) console.log('   ' + f + (LOCAL_ONLY_FILES[f] ? '  —— ' + LOCAL_ONLY_FILES[f] : ''));
    console.log();
  }

  if (newUp.length) {
    console.log('✘ 上游新增文件（本地缺失，需判断是否移植 / 加入同步清单）:');
    for (const f of newUp) console.log('   ' + f);
    console.log();
  }

  if (drift.length) {
    console.log('✘ 需要人工核对的差异（补丁行数不吻合 / 清单外的文件）:');
    for (const e of drift) {
      const kind = e.spec ? '行数与清单不同 —— 上游同期也改了这里' : '不在本地补丁清单里（应整体移植或补进清单）';
      console.log('   ' + e.rel + '  (+' + e.localOnly + '/-' + e.upstreamOnly + ')' + (e.date ? '  上游最后改动 ' + e.date : ''));
      console.log('       ' + kind);
      if (e.spec) console.log('       补丁说明: ' + e.spec.why);
    }
    console.log();
  }

  if (WANT_DIFF && (drift.length || newUp.length)) {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    for (const e of drift) {
      const out = path.join(REPORT_DIR, e.rel.replace(/[\\/]/g, '__') + '.diff');
      const d = sh(`diff -u "${path.join(UP, e.rel)}" "${path.join(LO, e.rel)}"`);
      fs.writeFileSync(out, d || '(无 diff 输出)\n');
    }
    console.log('diff 已写入: ' + path.relative(process.cwd(), REPORT_DIR) + '\n');
  }

  const problems = drift.length + newUp.length;
  if (!problems) {
    console.log('结论：上游改动已全部落地（本地补丁之外无差异）。');
  } else {
    console.log('结论：有 ' + problems + ' 处待处理。建议流程：');
    console.log('  1) node local/theme-drift.js --diff   # 看 diff');
    console.log('  2) 移植上游改动 → 重打本地补丁（清单见本脚本 PATCHES）');
    console.log('  3) node local/preview-build.js        # 真实树预览，不推送');
    console.log('  4) node sync/sync-via-cli.js && node local/sync-resources.js && node local/mock-publish.js');
    if (STRICT) process.exit(1);
  }
}

main();
