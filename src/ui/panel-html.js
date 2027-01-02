'use strict';

// 朱墨工作台：所有资源随插件分发，面板不加载外部字体、图标或脚本。
// 浅色「宣纸」/ 深色「夜墨」：墨色为主，朱色只用于批注（问题）、当前位置与焦点。
const fs = require('fs');
const path = require('path');

const ICONS = {
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h4"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  scan: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M7 12h10"/>',
  wrap: '<path d="M3 5h18M3 10h14a4 4 0 0 1 0 8h-5m3-3-3 3 3 3M3 15h4"/>',
  outdent: '<path d="M12 5h9M12 12h9M12 19h9M8 8l-4 4 4 4"/>',
  indent: '<path d="M12 5h9M12 12h9M12 19h9M4 8l4 4-4 4"/>',
  blank: '<path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/>',
  spacer: '<path d="M3 4h18M3 20h18M12 8v8M8.5 12h7"/>',
  convert: '<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>',
  ellipsis: '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
  corner: '<path d="M10 4H5v9M14 20h5v-9"/>',
  narrow: '<path d="M4 6h16M6 12h12M9 18h6"/>',
  hash: '<path d="M10 4 8 20M16 4l-2 16M4.5 9h15M4.5 15h15"/>',
  listcheck: '<path d="M11 6h10M11 12h10M11 18h10M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  batch: '<path d="M3 7V4h7l2 3h9v13H3z"/><path d="M8 13h8M8 16h5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  locate: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.5"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  folder: '<path d="M3 7V4h7l2 3h9v13H3z"/>',
  settings: '<path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  auto: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  history: '<path d="M4 5v5h5M4.5 15a8 8 0 1 0 .5-6.5M12 8v5l3 2"/>',
  log: '<path d="M5 4h14v16H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  refresh: '<path d="M20 4v6h-6M4 20v-6h6M5.5 9a7 7 0 0 1 13-1M18.5 15a7 7 0 0 1-13 1"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a8 8 0 0 1 16 0v1"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-4 4 3 3"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
};

function icon(name, cls) {
  return '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || ICONS.file) + '</svg>';
}

const CSS = `
:root{
  color-scheme:dark;
  --bg:#151412;--chrome:#1b1916;--chrome-hi:#ffffff0b;--card:#211f1b;--card-elev:#292621;--card-hi:#ffffff0e;--vol-bg:#26231e;--vol-grad:linear-gradient(180deg,#2b2722,#23201c);--inset:#191714;--hover:#302c27;--hover-soft:#ffffff0a;
  --badge-bg:#2c2823;--badge-line:#464038;
  --ink:#f0eadc;--ink-2:#bfb6a8;--ink-3:#9a9183;
  --line:#332f2a;--line-2:#4c463d;
  --zhu:#ed8168;--zhu-bright:#f49a84;--zhu-soft:#38211c;--zhu-tint:#ed81681c;--zhu-ring:#ed816838;--zhu-line:#8a4b3d;--zhu-line-soft:#ed816842;
  --tool-hover-line:#744d42;
  --ok:#87c49b;--ok-tint:#87c49b18;--ok-line:#87c49b3c;--dot-ok-ring:#87c49b26;
  --warn:#e4b062;--warn-tint:#e4b0621a;--warn-line:#e4b06248;--dot-warn-ring:#e4b0622b;
  --dot-err-ring:#ed816830;
  --btn:#f0eadc;--btn-ink:#181613;--btn-hover:#fffaf0;--btn-shadow:0 1px 3px #00000062;--btn-shadow-hover:0 4px 12px #00000054;
  --shadow:0 1px 3px #00000052;--shadow-hover:0 4px 12px #0000004c;--input-shadow:inset 0 1px 3px #00000044;--chrome-shadow:0 1px 0 #00000038;--chrome-bottom-shadow:0 -1px 0 #00000030;--vol-shadow:#0000003c;
  --radius:9px;
  --serif:"Songti SC","Noto Serif CJK SC","Source Han Serif SC","STSong",SimSun,serif;
}
body.vscode-light:not([data-theme="dark"]),body[data-theme="light"]{
  color-scheme:light;
  --bg:#f2ecdf;--chrome:#eae3d4;--chrome-hi:#ffffff96;--card:#fdfbf6;--card-elev:#f5efe3;--card-hi:#ffffffc8;--vol-bg:#f2ebdd;--vol-grad:linear-gradient(180deg,#f6f0e3,#eee6d7);--inset:#e5decb;--hover:#efe8d9;--hover-soft:#28241f0a;
  --badge-bg:#ebe4d5;--badge-line:#d3c8b2;
  --ink:#25211c;--ink-2:#564e44;--ink-3:#6b6256;
  --line:#ded5c3;--line-2:#c7bba4;
  --zhu:#a63221;--zhu-bright:#c64532;--zhu-soft:#f6e2db;--zhu-tint:#a6322114;--zhu-ring:#a6322126;--zhu-line:#d8a090;--zhu-line-soft:#a6322138;
  --tool-hover-line:#caa295;
  --ok:#2b6847;--ok-tint:#2b684714;--ok-line:#2b68473a;--dot-ok-ring:#2b684722;
  --warn:#945611;--warn-tint:#94561116;--warn-line:#94561140;--dot-warn-ring:#94561124;
  --dot-err-ring:#a6322126;
  --btn:#25211c;--btn-ink:#fcf8ef;--btn-hover:#3c362e;--btn-shadow:0 1px 3px #25211c30;--btn-shadow-hover:0 4px 12px #25211c38;
  --shadow:0 1px 3px #5a4a2a18;--shadow-hover:0 4px 12px #5a4a2a22;--input-shadow:inset 0 1px 2px #5a4a2a16;--chrome-shadow:0 1px 0 #5a4a2a14;--chrome-bottom-shadow:0 -1px 0 #5a4a2a12;--vol-shadow:#5a4a2a1c;
}
body.vscode-high-contrast:not([data-theme]){
  color-scheme:dark;
  --bg:var(--vscode-editor-background);--chrome:var(--vscode-editor-background);--chrome-hi:transparent;--card:var(--vscode-editor-background);--card-elev:var(--vscode-editor-background);--card-hi:transparent;--vol-bg:var(--vscode-editor-background);--vol-grad:none;--inset:var(--vscode-editor-background);--hover:var(--vscode-list-hoverBackground);--hover-soft:var(--vscode-list-hoverBackground);
  --badge-bg:var(--vscode-editor-background);--badge-line:var(--vscode-contrastBorder);
  --ink:var(--vscode-editor-foreground);--ink-2:var(--vscode-editor-foreground);--ink-3:var(--vscode-editor-foreground);
  --line:var(--vscode-contrastBorder);--line-2:var(--vscode-contrastBorder);
  --zhu:var(--vscode-focusBorder);--zhu-bright:var(--vscode-focusBorder);--zhu-soft:var(--vscode-list-activeSelectionBackground);--zhu-tint:transparent;--zhu-ring:transparent;--zhu-line:var(--vscode-contrastBorder);--zhu-line-soft:var(--vscode-contrastBorder);
  --tool-hover-line:var(--vscode-contrastBorder);
  --ok:#73e6a0;--ok-tint:#73e6a022;--ok-line:var(--vscode-contrastBorder);--dot-ok-ring:transparent;
  --warn:#ffd166;--warn-tint:#ffd16622;--warn-line:var(--vscode-contrastBorder);--dot-warn-ring:transparent;
  --dot-err-ring:transparent;
  --btn:var(--vscode-button-background);--btn-ink:var(--vscode-button-foreground);--btn-hover:var(--vscode-button-background);--btn-shadow:none;--btn-shadow-hover:none;
  --shadow:none;--shadow-hover:none;--input-shadow:none;--chrome-shadow:none;--chrome-bottom-shadow:none;--vol-shadow:transparent;
}
body.vscode-high-contrast-light:not([data-theme]){
  color-scheme:light;
  --bg:var(--vscode-editor-background);--chrome:var(--vscode-editor-background);--chrome-hi:transparent;--card:var(--vscode-editor-background);--card-elev:var(--vscode-editor-background);--card-hi:transparent;--vol-bg:var(--vscode-editor-background);--vol-grad:none;--inset:var(--vscode-editor-background);--hover:var(--vscode-list-hoverBackground);--hover-soft:var(--vscode-list-hoverBackground);
  --badge-bg:var(--vscode-editor-background);--badge-line:var(--vscode-contrastBorder);
  --ink:var(--vscode-editor-foreground);--ink-2:var(--vscode-editor-foreground);--ink-3:var(--vscode-editor-foreground);
  --line:var(--vscode-contrastBorder);--line-2:var(--vscode-contrastBorder);
  --zhu:var(--vscode-focusBorder);--zhu-bright:var(--vscode-focusBorder);--zhu-soft:var(--vscode-list-activeSelectionBackground);--zhu-tint:transparent;--zhu-ring:transparent;--zhu-line:var(--vscode-contrastBorder);--zhu-line-soft:var(--vscode-contrastBorder);
  --tool-hover-line:var(--vscode-contrastBorder);
  --ok:#0b6e35;--ok-tint:#0b6e351c;--ok-line:var(--vscode-contrastBorder);--dot-ok-ring:transparent;
  --warn:#8a4b00;--warn-tint:#8a4b001c;--warn-line:var(--vscode-contrastBorder);--dot-warn-ring:transparent;
  --dot-err-ring:transparent;
  --btn:var(--vscode-button-background);--btn-ink:var(--vscode-button-foreground);--btn-hover:var(--vscode-button-background);--btn-shadow:none;--btn-shadow-hover:none;
  --shadow:none;--shadow-hover:none;--input-shadow:none;--chrome-shadow:none;--chrome-bottom-shadow:none;--vol-shadow:transparent;
}
body.vscode-high-contrast:not([data-theme]) .ch.current,
body.vscode-high-contrast-light:not([data-theme]) .ch.current,
body.vscode-high-contrast:not([data-theme]) .silence-note,
body.vscode-high-contrast-light:not([data-theme]) .silence-note,
body.vscode-high-contrast:not([data-theme]) .tool:hover,
body.vscode-high-contrast-light:not([data-theme]) .tool:hover,
body.vscode-high-contrast:not([data-theme]) .tool-ico,
body.vscode-high-contrast-light:not([data-theme]) .tool-ico,
body.vscode-high-contrast:not([data-theme]) .docbar,
body.vscode-high-contrast-light:not([data-theme]) .docbar,
body.vscode-high-contrast:not([data-theme]) .composer,
body.vscode-high-contrast-light:not([data-theme]) .composer,
body.vscode-high-contrast:not([data-theme]) .brand-seal,
body.vscode-high-contrast-light:not([data-theme]) .brand-seal,
body.vscode-high-contrast:not([data-theme]) .primary:hover,
body.vscode-high-contrast-light:not([data-theme]) .primary:hover,
body.vscode-high-contrast:not([data-theme]) .segmented,
body.vscode-high-contrast-light:not([data-theme]) .segmented,
body.vscode-high-contrast:not([data-theme]) .segmented button[aria-selected="true"],
body.vscode-high-contrast-light:not([data-theme]) .segmented button[aria-selected="true"],
body.vscode-high-contrast:not([data-theme]) .theme-hint,
body.vscode-high-contrast-light:not([data-theme]) .theme-hint,
body.vscode-high-contrast:not([data-theme]) .file-status.dirty,
body.vscode-high-contrast-light:not([data-theme]) .file-status.dirty,
body.vscode-high-contrast:not([data-theme]) .file-status.saved,
body.vscode-high-contrast-light:not([data-theme]) .file-status.saved,
body.vscode-high-contrast:not([data-theme]) .check.warn,
body.vscode-high-contrast-light:not([data-theme]) .check.warn,
body.vscode-high-contrast:not([data-theme]) .check.ok,
body.vscode-high-contrast-light:not([data-theme]) .check.ok,
body.vscode-high-contrast:not([data-theme]) .check.paused,
body.vscode-high-contrast-light:not([data-theme]) .check.paused,
body.vscode-high-contrast:not([data-theme]) .check.clickable:hover,
body.vscode-high-contrast-light:not([data-theme]) .check.clickable:hover,
body.vscode-high-contrast:not([data-theme]) .quick button:hover,
body.vscode-high-contrast-light:not([data-theme]) .quick button:hover,
body.vscode-high-contrast:not([data-theme]) .secondary:hover,
body.vscode-high-contrast-light:not([data-theme]) .secondary:hover,
body.vscode-high-contrast:not([data-theme]) .search.active,
body.vscode-high-contrast-light:not([data-theme]) .search.active,
body.vscode-high-contrast:not([data-theme]) .search:focus-within,
body.vscode-high-contrast-light:not([data-theme]) .search:focus-within,
body.vscode-high-contrast:not([data-theme]) .link-input:focus,
body.vscode-high-contrast-light:not([data-theme]) .link-input:focus,
body.vscode-high-contrast:not([data-theme]) .status-line,
body.vscode-high-contrast-light:not([data-theme]) .status-line,
body.vscode-high-contrast:not([data-theme]) .status-line.is-ok,
body.vscode-high-contrast-light:not([data-theme]) .status-line.is-ok,
body.vscode-high-contrast:not([data-theme]) .status-line.is-warn,
body.vscode-high-contrast-light:not([data-theme]) .status-line.is-warn,
body.vscode-high-contrast:not([data-theme]) .preview.is-warn,
body.vscode-high-contrast-light:not([data-theme]) .preview.is-warn,
body.vscode-high-contrast:not([data-theme]) .sbadge,
body.vscode-high-contrast-light:not([data-theme]) .sbadge,
body.vscode-high-contrast:not([data-theme]) .sbadge.restricted,
body.vscode-high-contrast-light:not([data-theme]) .sbadge.restricted,
body.vscode-high-contrast:not([data-theme]) .opt-badge,
body.vscode-high-contrast-light:not([data-theme]) .opt-badge,
body.vscode-high-contrast:not([data-theme]) .check-summary,
body.vscode-high-contrast-light:not([data-theme]) .check-summary,
body.vscode-high-contrast:not([data-theme]) .proxy-badge,
body.vscode-high-contrast-light:not([data-theme]) .proxy-badge,
body.vscode-high-contrast:not([data-theme]) .preview.has-match,
body.vscode-high-contrast-light:not([data-theme]) .preview.has-match,
body.vscode-high-contrast:not([data-theme]) .toc-progress,
body.vscode-high-contrast-light:not([data-theme]) .toc-progress,
body.vscode-high-contrast:not([data-theme]) .taskbar.is-busy,
body.vscode-high-contrast-light:not([data-theme]) .taskbar.is-busy,
body.vscode-high-contrast:not([data-theme]) .srow-bar,
body.vscode-high-contrast-light:not([data-theme]) .srow-bar,
body.vscode-high-contrast:not([data-theme]) .section-title .count:not(:empty),
body.vscode-high-contrast-light:not([data-theme]) .section-title .count:not(:empty),
body.vscode-high-contrast:not([data-theme]) .cancel,
body.vscode-high-contrast-light:not([data-theme]) .cancel{
  outline:1px solid var(--vscode-contrastBorder);
  outline-offset:-1px;
}
body.vscode-high-contrast:not([data-theme]) .ch .ln,
body.vscode-high-contrast-light:not([data-theme]) .ch .ln,
body.vscode-high-contrast:not([data-theme]) .doc-meta,
body.vscode-high-contrast-light:not([data-theme]) .doc-meta,
body.vscode-high-contrast:not([data-theme]) .check-sub,
body.vscode-high-contrast-light:not([data-theme]) .check-sub,
body.vscode-high-contrast:not([data-theme]) .srow-bar-fill.is-restricted,
body.vscode-high-contrast-light:not([data-theme]) .srow-bar-fill.is-restricted{
  opacity:1;
}
body.vscode-high-contrast:not([data-theme]) #taskText.is-error,
body.vscode-high-contrast-light:not([data-theme]) #taskText.is-error,
body.vscode-high-contrast:not([data-theme]) #taskText.is-warn,
body.vscode-high-contrast-light:not([data-theme]) #taskText.is-warn{
  color:var(--vscode-editor-foreground);
  text-decoration:underline;
}
body.vscode-high-contrast:not([data-theme]) .tab[aria-selected="true"]::after,
body.vscode-high-contrast-light:not([data-theme]) .tab[aria-selected="true"]::after{
  height:3px;
}
body.vscode-high-contrast:not([data-theme]) .srow .spine,
body.vscode-high-contrast-light:not([data-theme]) .srow .spine{
  background:var(--vscode-editor-background);
  color:var(--vscode-editor-foreground);
  border:1px solid var(--vscode-contrastBorder);
  box-shadow:none;
}
*{box-sizing:border-box}
::selection{background:var(--zhu-soft);color:var(--ink)}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--vscode-font-family,system-ui),"Microsoft YaHei",sans-serif;font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased}
button,input,textarea{font:inherit;color:inherit}
input,textarea{caret-color:var(--zhu)}
button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;border:0;border-radius:6px;padding:5px 9px;background:transparent;cursor:pointer;white-space:nowrap}
button:hover{background:var(--hover)}
button:disabled{opacity:.4;cursor:default}
button:disabled:hover{background:transparent}
:focus-visible{outline:2px solid var(--vscode-focusBorder,var(--zhu));outline-offset:1px}
[hidden]{display:none!important}
.icon{width:16px;height:16px;flex:none}
.muted{color:var(--ink-2)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:10px;border:3px solid transparent;background-clip:content-box}::-webkit-scrollbar-thumb:hover{background:var(--ink-3);background-clip:content-box}::-webkit-scrollbar-track{background:transparent}

/* 框架：页眉 / 可滚动主体 / 任务栏 */
.app{height:100vh;display:flex;flex-direction:column;min-width:0}
.header{flex:none;display:flex;align-items:center;gap:8px;height:44px;padding:0 10px 0 12px;border-bottom:1px solid var(--line);background:var(--chrome);box-shadow:inset 0 -1px 0 var(--chrome-hi),var(--chrome-shadow)}
.brand-seal{display:inline-grid;place-items:center;width:22px;height:22px;flex:none;border-radius:5px;background:var(--zhu-soft);border:1px solid var(--zhu-line-soft);color:var(--zhu);font-family:var(--serif);font-size:12px;font-weight:700;line-height:1;letter-spacing:0;user-select:none}
.header-divider{width:1px;height:16px;background:var(--line);flex:none}
.tabs{display:flex;align-self:stretch;gap:2px}
.tab{position:relative;align-self:stretch;min-height:0;padding:0 12px;border-radius:0;color:var(--ink-2);font-weight:500;transition:background-color .15s,color .15s}
.tab:hover{background:var(--hover-soft);color:var(--ink)}
.tab[aria-selected="true"]{color:var(--ink);font-weight:600;background:linear-gradient(180deg,transparent 58%,var(--zhu-tint))}
.tab[aria-selected="true"]:hover{background:linear-gradient(180deg,transparent 58%,var(--zhu-tint))}
.tab[aria-selected="true"]::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2.5px;border-radius:2px 2px 0 0;background:linear-gradient(90deg,var(--zhu),var(--zhu-bright))}
.tab-busy-dot{width:6px;height:6px;border-radius:50%;background:var(--warn);box-shadow:0 0 0 2.5px var(--dot-warn-ring);flex:none;animation:pulse 1.4s ease-in-out infinite}
.header-actions{display:flex;gap:3px;margin-left:auto}
.icon-btn{width:30px;min-width:30px;padding:0;color:var(--ink-2);transition:background-color .15s,color .15s}
.icon-btn:hover{color:var(--ink)}
#themeButton.locked{background:var(--zhu-tint);color:var(--zhu)}
#themeButton.locked:hover{background:var(--zhu-soft);color:var(--zhu)}
#themeButton .icon{display:none}
body:not([data-theme]) #themeButton .i-auto,body[data-theme="light"] #themeButton .i-light,body[data-theme="dark"] #themeButton .i-dark{display:block}
.main{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column}
.page{width:100%;max-width:1160px;margin:0 auto;padding:14px 16px 18px}

/* 通用区块 */
.section{margin-top:16px}
.section-head{display:flex;align-items:center;gap:6px;min-height:28px;margin-bottom:8px}
.section-title{margin:0;font-size:11px;font-weight:700;letter-spacing:.11em;color:var(--ink-2);text-transform:uppercase}
.section-title .count{margin-left:6px;letter-spacing:0;font-weight:600;color:var(--ink-3)}
.section-title .count:not(:empty){display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;font-size:10px;line-height:1.45;background:var(--badge-bg);border:1px solid var(--badge-line);color:var(--ink-2);vertical-align:middle}
.section-title .count.filtered:not(:empty){background:var(--zhu-tint);border-color:var(--zhu-line-soft);color:var(--zhu)}
.section-head .spacer{flex:1}
.ghost{min-height:26px;padding:3px 8px;font-size:12px;color:var(--ink-2);transition:background-color .15s,color .15s}
.ghost:hover{color:var(--ink)}
.ghost .icon{width:14px;height:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow),inset 0 1px 0 var(--card-hi)}
.primary{background:var(--btn);color:var(--btn-ink);border-radius:var(--radius);font-weight:600;min-height:38px;padding:8px 14px;box-shadow:var(--btn-shadow);transition:background-color .15s,transform .12s,box-shadow .15s}
.primary:hover{background:var(--btn-hover);box-shadow:var(--btn-shadow-hover);transform:translateY(-.5px)}
.primary:active:not(:disabled){transform:translateY(.5px);box-shadow:var(--btn-shadow)}
.primary:disabled:hover{background:var(--btn);box-shadow:var(--btn-shadow);transform:none}
.secondary{border:1px solid var(--line-2);border-radius:var(--radius);min-height:38px;padding:7px 12px;font-weight:500;background:var(--card-elev);box-shadow:inset 0 1px 0 var(--card-hi);transition:background-color .15s,border-color .15s,transform .12s,box-shadow .15s}
.secondary:hover{background:var(--hover);border-color:var(--tool-hover-line);box-shadow:var(--shadow-hover),inset 0 1px 0 var(--card-hi)}
.secondary:active:not(:disabled){transform:translateY(.5px)}
.full{width:100%}
.empty{color:var(--ink-3);padding:24px 12px;text-align:center;font-size:12px;white-space:normal}
.empty-action{margin-top:8px}

/* 整理页 */
.page-organize{display:flex;flex-direction:column;flex:1 0 auto}
.org-side{flex:none}
.org-toc{flex:1 1 auto;display:flex;flex-direction:column;min-height:240px}
.docbar{display:flex;flex-direction:column;gap:5px;padding:9px 11px 8px;min-width:0;background:linear-gradient(180deg,var(--card),var(--card-elev))}
.docbar-main{display:flex;align-items:center;gap:8px;min-height:28px;min-width:0}
.doc-ico{display:inline-grid;place-items:center;width:27px;height:27px;flex:none;border-radius:7px;background:var(--zhu-tint);border:1px solid var(--zhu-line-soft);color:var(--zhu)}
.doc-ico .icon{width:14px;height:14px}
.file-name{flex:1 1 auto;min-width:0;justify-content:flex-start;gap:6px;min-height:26px;padding:2px 6px;margin-left:-3px;font-weight:600;font-size:13.5px;letter-spacing:.01em;text-align:left;white-space:normal;overflow-wrap:anywhere}
.file-name .icon{width:13px;height:13px;color:var(--ink-3);opacity:.45;transition:opacity .15s,color .15s}
.file-name:hover .icon,.file-name:focus-visible .icon{opacity:1;color:var(--zhu)}
.doc-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;padding-top:5px;border-top:1px solid var(--line);font-size:11px;line-height:1.4;color:var(--ink-3);font-variant-numeric:tabular-nums}
.doc-meta-sep{opacity:.45;user-select:none}
.doc-meta-pos{color:var(--ink-2);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.check-summary{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:600;line-height:1.5;border:1px solid var(--badge-line);background:var(--badge-bg);color:var(--ink-2);font-variant-numeric:tabular-nums}
.check-summary.is-ok{color:var(--ok);background:var(--ok-tint);border-color:var(--ok-line)}
.check-summary.is-warn{color:var(--zhu);background:var(--zhu-tint);border-color:var(--zhu-line-soft)}
.check-summary.is-paused{color:var(--warn);background:var(--warn-tint);border-color:var(--warn-line)}
.file-status{margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:500;color:var(--ink-3)}
.file-status.saved{color:var(--ok);padding:2px 8px;border-radius:999px;background:var(--ok-tint);border:1px solid var(--ok-line)}
.file-status.saved::before{content:"";width:5px;height:5px;border-radius:50%;background:currentColor}
.file-status.dirty{color:var(--warn);padding:2px 8px;border-radius:999px;background:var(--warn-tint);border:1px solid var(--warn-line)}
.file-status.dirty::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.checks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.check{position:relative;display:flex;flex-direction:column;gap:2px;padding:9px 7px 7px 12px;min-width:0;overflow:hidden;transition:border-color .15s,background-color .15s,box-shadow .15s,transform .12s}
.check.clickable{cursor:pointer}
.check.clickable:hover{border-color:var(--line-2);transform:translateY(-1px);box-shadow:var(--shadow-hover),inset 0 1px 0 var(--card-hi)}
.check.clickable:active{transform:translateY(.5px)}
.check.warn.clickable:hover{border-color:var(--zhu-line);box-shadow:var(--shadow-hover),inset 0 1px 0 var(--card-hi)}
.check.ok:hover{border-color:var(--ok-line);box-shadow:var(--shadow-hover),inset 0 1px 0 var(--card-hi)}
.check.paused.clickable:hover{border-color:var(--warn-line);box-shadow:var(--shadow-hover),inset 0 1px 0 var(--card-hi)}
.check::before{content:"";position:absolute;left:0;top:9px;bottom:9px;width:2.5px;border-radius:0 2px 2px 0;background:var(--line-2)}
.check.warn{border-color:var(--zhu-line-soft);background:linear-gradient(105deg,var(--zhu-tint),var(--card) 62%)}
.check.warn::before{width:3px;background:var(--zhu)}
.check.warn .arrows button:hover{color:var(--zhu)}
.check.ok{border-color:var(--ok-line);background:linear-gradient(105deg,var(--ok-tint),var(--card) 62%)}
.check.ok::before{width:3px;background:var(--ok)}
.check.paused{border-color:var(--warn-line);background:linear-gradient(105deg,var(--warn-tint),var(--card) 62%)}
.check.paused::before{width:3px;background:var(--warn)}
.check.pending::before{background:var(--warn);animation:pulse 1.2s ease-in-out infinite}
.check.pending .check-count{color:var(--warn);animation:pulse 1.2s ease-in-out infinite}
.check.inactive{opacity:.66}
.check-label{font-size:11px;font-weight:500;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.check-body{display:flex;align-items:center;gap:4px}
.check-count{flex:1;min-width:0;font-size:clamp(17px,4.2vw,21px);font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink-3)}
.check.warn .check-count{color:var(--zhu)}
.check.ok .check-count{color:var(--ok)}
.check.paused .check-count{color:var(--warn)}
.check.ok .check-count::after{content:" ✓";font-size:11px;font-weight:600}
.check-sub{font-size:10px;line-height:1.35;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.check.warn .check-sub{color:var(--ink-2)}
.check.ok .check-sub{color:var(--ok);opacity:.9}
.check.paused .check-sub{color:var(--warn)}
.arrows{display:flex;flex:none}
.arrows button{width:23px;min-width:23px;min-height:24px;padding:0;border-radius:5px;color:var(--ink-2);transition:background-color .12s,color .12s,transform .1s}
.arrows button:active:not(:disabled){transform:scale(.92)}
.arrows .icon{width:14px;height:14px}
.silence-note{display:flex;align-items:center;gap:8px;margin:8px 0 0;padding:7px 10px;border:1px solid var(--zhu-line-soft);border-radius:var(--radius);background:var(--zhu-soft);color:var(--ink);font-size:12px}
.silence-note span{flex:1;min-width:0;white-space:normal}
.silence-note button{min-height:24px;padding:2px 9px;font-size:12px;font-weight:600;color:var(--zhu);background:var(--card);border:1px solid var(--zhu-line-soft)}
.silence-note button:hover{background:var(--zhu-tint);border-color:var(--zhu-line)}
.check-btn.emph{color:var(--zhu);font-weight:600}
.tools-box{margin-top:16px}
.tools-box>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:6px;min-height:28px;margin:0 -6px 8px;padding:0 6px;border-radius:6px;transition:background-color .15s}
.tools-box>summary:hover{background:var(--hover-soft)}
.tools-box>summary::-webkit-details-marker{display:none}
.tools-box>summary .hint{margin-left:auto;font-size:11px;color:var(--ink-3)}
.tools-box>summary .chev{width:14px;height:14px;color:var(--ink-3);transition:transform .15s;transform:rotate(-90deg)}
.tools-box[open]>summary .chev{transform:none}
.tool-group+.tool-group{margin-top:11px}
.group-label{display:flex;align-items:center;gap:7px;font-size:11px;font-weight:600;color:var(--ink-3);margin:0 0 7px 2px}
.group-label::before{content:"";width:4px;height:4px;border-radius:50%;background:var(--line-2);flex:none}
.group-label::after{content:"";flex:1;height:1px;background:var(--line)}
.tools{display:grid;grid-template-columns:repeat(auto-fill,minmax(124px,1fr));gap:6px}
.tool{position:relative;justify-content:flex-start;gap:8px;min-height:36px;padding:5px 9px 5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);box-shadow:inset 0 1px 0 var(--card-hi);font-size:12px;text-align:left;white-space:normal;min-width:0;overflow:hidden;transition:border-color .15s,background-color .15s,transform .12s,box-shadow .15s}
.tool::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:2px;border-radius:2px;background:var(--zhu);opacity:0;transition:opacity .15s}
.tool.tool-core{border-color:var(--line-2);background:linear-gradient(180deg,var(--card),var(--card-elev));box-shadow:var(--shadow),inset 0 1px 0 var(--card-hi)}
.tool.tool-core::before{opacity:.48}
.tool-ico{display:inline-grid;place-items:center;width:24px;height:24px;flex:none;border-radius:6px;background:var(--card-elev);border:1px solid var(--line);color:var(--ink-2);transition:background-color .15s,border-color .15s,color .15s}
.tool.tool-core .tool-ico{background:var(--zhu-tint);border-color:var(--zhu-line-soft);color:var(--zhu)}
.tool:hover{border-color:var(--tool-hover-line);background:var(--hover);transform:translateY(-1px);box-shadow:var(--shadow-hover),inset 0 1px 0 var(--card-hi)}
.tool:hover::before{opacity:.95}
.tool:hover .tool-ico{background:var(--zhu-soft);border-color:var(--zhu-line-soft);color:var(--zhu)}
.tool:active{transform:none}
.tool .icon{width:14px;height:14px}
.tool>span:last-child{min-width:0;overflow-wrap:anywhere;font-weight:500}
.tool.tool-core>span:last-child{font-weight:600;color:var(--ink)}
.search{display:flex;align-items:center;gap:7px;height:33px;padding:0 6px 0 10px;margin-bottom:8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink-3);box-shadow:var(--input-shadow);transition:border-color .15s,box-shadow .15s}
.search.active{border-color:var(--zhu-line-soft)}
.search.active .icon{color:var(--zhu)}
.search:focus-within{border-color:var(--zhu-line);box-shadow:0 0 0 2px var(--zhu-tint)}
.search:focus-within .icon{color:var(--zhu)}
.search .icon{width:14px;height:14px}
.search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font-size:12px;color:var(--ink)}
.search input[type="search"]::-webkit-search-cancel-button{display:none}
.search-clear{width:22px;min-width:22px;min-height:22px;padding:0;color:var(--ink-3)}
.search-clear:hover{color:var(--ink)}
.search-clear .icon{width:12px;height:12px}
input::placeholder,textarea::placeholder{color:var(--ink-3);opacity:1}
.toc-progress{height:2.5px;border-radius:999px;background:var(--inset);margin:0 2px 7px;overflow:hidden}
.toc-progress-fill{height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,var(--zhu),var(--zhu-bright));transition:width .22s ease-out}
.chapter-list{position:relative;flex:1 1 0;min-height:max(220px,55vh);overflow-y:auto;padding:5px}
.ch{position:relative;display:flex;align-items:baseline;justify-content:flex-start;gap:10px;width:100%;min-height:31px;padding:5px 10px;border-radius:6px;font-size:12.5px;font-weight:400;text-align:left;white-space:normal;min-width:0;transition:background-color .12s,color .12s}
.ch .num{flex:none;min-width:26px;font-family:var(--vscode-editor-font-family,monospace);font-size:10.5px;color:var(--ink-3);font-variant-numeric:tabular-nums;opacity:.85}
.ch .t{flex:1;min-width:0;overflow-wrap:anywhere}
.ch .ln{flex:none;font-size:10.5px;font-family:var(--vscode-editor-font-family,monospace);color:var(--ink-3);opacity:.58;font-variant-numeric:tabular-nums;transition:opacity .12s,color .12s}
.ch:hover .ln,.ch.current .ln{opacity:1}
.ch:hover:not(.current):not(.vol){background:var(--hover)}
.ch:hover:not(.current):not(.vol)::before{content:"";position:absolute;left:0;top:7px;bottom:7px;width:2px;border-radius:1px;background:var(--line-2)}
.ch:hover .num{color:var(--ink-2);opacity:1}
.ch.current{background:linear-gradient(90deg,var(--zhu-soft),var(--zhu-tint) 82%,transparent);box-shadow:inset 0 0 0 1px var(--zhu-line-soft);color:var(--ink);font-weight:600}
.ch.current:hover{background:linear-gradient(90deg,var(--zhu-soft),var(--zhu-tint) 88%,transparent)}
.ch.current::before{content:"";position:absolute;left:0;top:5px;bottom:5px;width:3px;border-radius:2px;background:var(--zhu)}
.ch.current .num{color:var(--zhu);opacity:1;font-weight:600}
.ch.current .ln{color:var(--ink-2)}
.ch.vol{position:sticky;top:0;z-index:1;margin:5px -5px 2px;width:calc(100% + 10px);padding:6px 14px;border-radius:0;background:var(--vol-grad,var(--vol-bg));box-shadow:0 -5px 0 var(--vol-bg),0 2px 6px var(--vol-shadow);color:var(--ink-2);font-family:var(--serif);font-weight:700;font-size:12px;letter-spacing:.06em;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.ch.vol::before{content:"";position:absolute;left:0;top:6px;bottom:6px;width:2.5px;border-radius:0 2px 2px 0;background:var(--line-2)}
.ch.vol:first-child{margin-top:-1px;border-top-color:transparent}
.ch.vol:hover{background:var(--hover)}
.ch.vol .num{display:none}
.ch.vol.current{color:var(--zhu)}
.ch.vol.current::before{width:3.5px;background:var(--zhu)}

/* 抓取页 */
.page-scrape{max-width:700px}
.segmented{display:grid;grid-template-columns:1fr 1fr;gap:3px;padding:3px;border:1px solid var(--line);border-radius:10px;background:var(--inset);margin-bottom:14px}
.segmented button{min-height:33px;border-radius:7px;color:var(--ink-2);font-weight:500;gap:6px;transition:background-color .15s,color .15s,border-color .15s}
.segmented button .icon{width:14px;height:14px;opacity:.7;transition:opacity .15s,color .15s}
.segmented button:hover{background:var(--hover-soft);color:var(--ink)}
.segmented button[aria-selected="true"]{background:var(--card);border:1px solid var(--line-2);color:var(--ink);font-weight:600;box-shadow:var(--shadow),inset 0 1px 0 var(--card-hi)}
.segmented button[aria-selected="true"] .icon{color:var(--zhu);opacity:1}
.status-line{position:relative;display:flex;align-items:center;gap:8px;min-height:36px;padding:5px 8px 5px 12px;margin-bottom:12px;font-size:12px;overflow:hidden;transition:border-color .15s,background-color .15s}
.status-line.is-ok,.status-line:has(.cookie.ok){background:linear-gradient(90deg,var(--ok-tint),var(--card) 58%);border-left:2.5px solid var(--ok)}
.status-line.is-warn,.status-line:has(.cookie.warn){background:linear-gradient(90deg,var(--warn-tint),var(--card) 58%);border-left:2.5px solid var(--warn)}
.status-line .text{flex:1;min-width:0;white-space:normal;color:var(--ink-2)}
.proxy-badge{display:inline-flex;align-items:center;flex:none;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:600;line-height:1.5;background:var(--badge-bg);border:1px solid var(--badge-line);color:var(--ink-2)}
.proxy-badge.is-direct{color:var(--ok);background:var(--ok-tint);border-color:var(--ok-line)}
.cookie{display:inline-flex;align-items:center;gap:7px;font-weight:500;color:var(--ink-2)}
.cookie::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--ink-3);flex:none}
.cookie.ok{color:var(--ink)}.cookie.ok::before{background:var(--ok)}
.cookie.warn{color:var(--warn)}.cookie.warn::before{background:var(--warn)}
.composer{padding:12px 13px 13px}
.input-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-bottom:7px}
.input-label{font-weight:600;font-size:12.5px;color:var(--ink)}
.input-meta{font-size:11px;color:var(--ink-3)}
.input-head .spacer{flex:1}
.clear-input-btn{min-height:22px;padding:1px 6px;font-size:11px;color:var(--ink-3)}
.clear-input-btn:hover{color:var(--zhu)}
.clear-input-btn .icon{width:11px;height:11px}
.link-input{display:block;width:100%;min-height:94px;resize:vertical;background:var(--inset);border:1px solid var(--line);border-radius:8px;padding:10px 11px;font-family:var(--vscode-editor-font-family,monospace);font-size:12px;line-height:1.7;overflow-wrap:anywhere;outline:0;box-shadow:var(--input-shadow);transition:border-color .15s,box-shadow .15s,background-color .15s}
.link-input:focus{background:var(--card);border-color:var(--zhu-line);box-shadow:0 0 0 2.5px var(--zhu-ring)}
.preview{min-height:22px;font-size:11.5px;color:var(--ink-3);margin:8px 0 11px;padding:2px 2px;border-radius:6px;overflow-wrap:anywhere;transition:color .15s,background-color .15s,border-color .15s}
.preview.has-match{color:var(--ink);font-weight:500;padding:4px 9px;background:var(--ok-tint);border:1px solid var(--ok-line)}
.preview.is-warn{color:var(--warn);font-weight:500;padding:4px 9px;background:var(--warn-tint);border:1px solid var(--warn-line)}
.action-row{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:8px}
.quick{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:9px}
.quick button{flex-direction:column;gap:4px;min-height:50px;padding:7px 5px;border:1px solid var(--line);border-radius:8px;background:var(--card-elev);font-size:11px;color:var(--ink-2);white-space:normal;text-align:center;transition:border-color .15s,background-color .15s,color .15s,transform .12s,box-shadow .15s}
.quick button:hover{color:var(--ink);border-color:var(--line-2);background:var(--hover);transform:translateY(-1px);box-shadow:var(--shadow-hover)}
.quick button:hover .icon{color:var(--zhu)}
.quick button:active{transform:none}
.quick .icon{width:16px;height:16px}
.series-search{height:30px;margin-bottom:8px;border-radius:7px}
.series-list{max-height:360px;overflow-y:auto}
.srow{display:flex;align-items:center;gap:11px;padding:10px 12px;min-width:0;transition:background-color .15s}
.srow:hover{background:var(--hover)}
.srow+.srow{border-top:1px solid var(--line)}
.srow .spine{display:grid;place-items:center;width:26px;height:34px;flex:none;border-radius:2px 5px 5px 2px;background:var(--zhu-soft);color:var(--zhu);font-family:var(--serif);font-size:14px;font-weight:700;box-shadow:inset 3px 0 0 var(--zhu-line),inset 5px 0 0 var(--zhu-tint),0 1px 2px #00000018;transition:box-shadow .15s,transform .15s}
.srow:hover .spine{box-shadow:inset 3px 0 0 var(--zhu),inset 5px 0 0 var(--zhu-tint),0 2px 6px #00000024;transform:translateY(-1px)}
.srow-main{flex:1;min-width:0}
.srow-actions{display:flex;gap:2px;flex:none;margin-left:auto}
.srow-actions .icon-btn{width:28px;min-width:28px;min-height:28px}
.srow-actions .icon-btn:hover{color:var(--zhu)}
.srow .st{font-size:12.5px;font-weight:600;overflow-wrap:anywhere;color:var(--ink)}
.srow .sm{font-size:11px;color:var(--ink-3);margin-top:2px;overflow-wrap:anywhere}
.srow-bar{height:3px;border-radius:999px;background:var(--inset);margin-top:5px;overflow:hidden}
.srow-bar-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--zhu),var(--zhu-bright));min-width:4px}
.srow-bar-fill.is-restricted{background:var(--ink-3);opacity:.65}
.sbadge{display:inline-flex;align-items:center;margin-left:6px;padding:0 6px;border-radius:999px;font-size:10px;line-height:1.5;font-weight:600;color:var(--warn);background:var(--warn-tint);border:1px solid var(--warn-line);vertical-align:middle}
.sbadge.restricted{color:var(--ink-2);background:var(--badge-bg);border-color:var(--badge-line)}
.options{margin-top:14px}
.options>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:6px;min-height:30px;margin:0 -6px;padding:0 6px;font-size:12px;color:var(--ink-2);border-radius:6px;transition:background-color .15s}
.options>summary:hover{background:var(--hover-soft)}
.options>summary::-webkit-details-marker{display:none}
.options>summary .chev{width:14px;height:14px;transition:transform .15s;transform:rotate(-90deg)}
.options[open]>summary .chev{transform:none}
.opt-badge{display:inline-flex;align-items:center;margin-left:auto;padding:1px 7px;border-radius:999px;font-size:10px;line-height:1.45;font-weight:600;color:var(--warn);background:var(--warn-tint);border:1px solid var(--warn-line)}
.options-body{padding:8px 10px 8px 12px;margin-top:4px;border:1px solid var(--line);border-radius:8px;background:var(--card-elev)}
.force-row{display:flex;align-items:flex-start;gap:8px;font-size:12px;margin:2px 0;cursor:pointer}
.force-row input{accent-color:var(--zhu);margin:3px 0 0;flex:none}
.force-note{font-size:11px;color:var(--ink-3);margin:2px 0 8px 21px}
.meta-line{font-size:11px;line-height:1.7;color:var(--ink-3);overflow-wrap:anywhere;margin:2px 0;font-family:var(--vscode-editor-font-family,monospace)}

/* 任务栏 */
.taskbar{position:relative;flex:none;display:flex;align-items:center;gap:8px;min-height:38px;padding:4px 8px 4px 16px;border-top:1px solid var(--line);background:var(--chrome);box-shadow:inset 0 1px 0 var(--chrome-hi),var(--chrome-bottom-shadow);font-size:12px;transition:background-color .2s}
.taskbar.is-busy{background:linear-gradient(90deg,var(--warn-tint),var(--chrome) 45%)}
.dot{width:7px;height:7px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 3px var(--dot-ok-ring);flex:none}
.dot.busy{background:var(--warn);box-shadow:0 0 0 3px var(--dot-warn-ring);animation:pulse 1.4s ease-in-out infinite}
.dot.warn{background:var(--warn);box-shadow:0 0 0 3px var(--dot-warn-ring)}
.dot.error{background:var(--zhu);box-shadow:0 0 0 3px var(--dot-err-ring)}
#taskText{flex:1;min-width:0;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:color .15s}
#taskText.is-error{color:var(--zhu);font-weight:500}
#taskText.is-warn{color:var(--warn);font-weight:500}
.taskbar-sep{width:1px;height:16px;background:var(--line);flex:none;margin:0 2px}
.taskbar .ghost{min-height:28px}
.cancel{color:var(--zhu)!important;background:var(--zhu-tint);font-weight:600}
.cancel:hover{background:var(--zhu-soft)}
.progress{position:absolute;left:0;right:0;top:-1px;height:2.5px;overflow:hidden;background:var(--line)}
.progress-fill{height:100%;width:0;background:linear-gradient(90deg,var(--zhu),var(--zhu-bright));box-shadow:0 0 6px var(--zhu-line-soft);transition:width .25s}
.progress:not(.indeterminate) .progress-fill{min-width:6px}
.progress.indeterminate .progress-fill{width:30%;animation:progress 1.5s ease-in-out infinite}
.theme-hint{position:fixed;top:54px;right:12px;z-index:5;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--line-2);border-radius:7px;background:var(--btn);color:var(--btn-ink);font-size:12px;box-shadow:0 4px 14px #0000002e;pointer-events:none;animation:hintIn .18s ease-out}
.theme-hint::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--zhu);flex:none}
.theme-hint:empty{display:none}
@keyframes hintIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@keyframes progress{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}
@keyframes pulse{50%{opacity:.35}}

/* 宽面板：目录独占右栏 */
@media (min-width:640px){
  .page-organize{flex-direction:row;gap:18px;flex:1 1 0;min-height:0;padding-bottom:14px}
  .org-side{width:clamp(312px,43%,380px);overflow-y:auto;margin:-4px 0;padding:4px 18px 6px 4px;border-right:1px solid var(--line)}
  .org-toc{min-height:0}
  .chapter-list{min-height:160px}
  .org-toc>.section:first-child{margin-top:0}
}
/* 中窄侧栏过渡断点：避免三位数或 0 ✓ 与左右箭头挤压 */
@media (max-width:400px){
  .checks{gap:6px}
  .check{padding:8px 5px 6px 10px}
  .check-count{font-size:17px}
  .arrows button{width:20px;min-width:20px}
}
/* 窄面板 */
@media (max-width:340px){
  .brand-seal,.header-divider,.input-meta,.proxy-badge,.check-summary{display:none}
  .page{padding:12px 10px}
  .header{padding:0 6px 0 4px;gap:6px}
  .tab{padding:0 8px}
  .checks{grid-template-columns:1fr;gap:5px}
  .check{flex-direction:row;align-items:center;padding:5px 6px 5px 11px}
  .check::before{top:7px;bottom:7px}
  .check-label{flex:1;font-size:12px;color:var(--ink)}
  .check-count{flex:none;font-size:14px;text-align:right}
  .check-sub{display:none}
  .quick button{min-height:44px}
  .action-row{grid-template-columns:1fr}
}
@media (pointer:coarse){button,summary{min-height:40px}.arrows button{width:34px;min-height:36px}input,textarea{font-size:16px!important}}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important;animation:none!important}.progress.indeterminate .progress-fill{width:100%;opacity:.5}}
`;

function buildPanelHtml() {
  const script = fs.readFileSync(path.join(__dirname, 'panel-webview.js'), 'utf8');
  const nonce = require('crypto').randomBytes(16).toString('hex');
  const tool = (command, label, name, doc = true, core = false, tip = '') =>
    '<button type="button" class="tool' + (core ? ' tool-core' : '') + '" data-run="' + command + '"' + (doc ? ' data-doc' : '') + (tip ? ' title="' + tip + '"' : '') + '>' +
    '<span class="tool-ico" aria-hidden="true">' + icon(name) + '</span><span>' + label + '</span></button>';
  const group = (label, items) => '<div class="tool-group"><p class="group-label">' + label + '</p><div class="tools">' + items.join('') + '</div></div>';
  const check = (name, id, prev, next) =>
    '<div class="check card" id="row' + id + '" data-jump-next="' + next + '">' +
    '<span class="check-label">' + name + '</span>' +
    '<div class="check-body"><span class="check-count" id="count' + id + '">—</span>' +
    '<span class="arrows"><button type="button" data-doc data-run="' + prev + '" aria-label="上一处' + name + '" title="上一处">' + icon('left') + '</button>' +
    '<button type="button" data-doc data-run="' + next + '" aria-label="下一处' + name + '" title="下一处">' + icon('right') + '</button></span></div>' +
    '<span class="check-sub" id="sub' + id + '">未检查</span></div>';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>小说工具箱</title>
<style>${CSS}</style>
</head>
<body>
<div class="app">
  <header class="header">
    <span class="brand-seal" aria-hidden="true">墨</span>
    <span class="header-divider" aria-hidden="true"></span>
    <nav class="tabs" role="tablist" aria-label="工具箱页面">
      <button type="button" class="tab" id="organizeTab" data-tab="organize" role="tab" aria-selected="true" tabindex="0" aria-controls="tab-organize">整理</button>
      <button type="button" class="tab" id="scrapeTab" data-tab="scrape" role="tab" aria-selected="false" tabindex="-1" aria-controls="tab-scrape">抓取<span class="tab-busy-dot" id="scrapeTabDot" hidden aria-hidden="true"></span></button>
    </nav>
    <div class="header-actions">
      <button type="button" class="icon-btn" id="themeButton" data-action="theme" aria-label="切换面板主题" title="主题：跟随 VS Code">${icon('auto', 'i-auto')}${icon('sun', 'i-light')}${icon('moon', 'i-dark')}</button>
      <button type="button" class="icon-btn" data-host="openSettings" aria-label="打开插件设置" title="插件设置">${icon('settings')}</button>
    </div>
  </header>
  <main class="main">
    <section id="tab-organize" class="page page-organize" role="tabpanel" aria-labelledby="organizeTab">
      <div class="org-side">
        <div class="docbar card">
          <div class="docbar-main"><span class="doc-ico" aria-hidden="true">${icon('file')}</span><button type="button" class="file-name" id="fileName" data-doc data-host="renameFile" title="点击重命名当前文件"><span id="fileNameText">正在读取文件…</span>${icon('pencil')}</button><span class="file-status" id="fileStatus"></span></div>
          <div class="doc-meta" id="docMeta">正在读取文稿信息…</div>
        </div>
        <div class="section">
          <div class="section-head"><h2 class="section-title">校对</h2><span class="check-summary" id="checkSummary" hidden></span><span class="spacer"></span><button type="button" class="ghost check-btn" id="checkBtn" data-doc data-run="check" title="立即检查全文（Alt+F8）">${icon('scan')}检查全文</button></div>
          <div class="checks" aria-label="检查结果">
            ${check('空白', 'Ws', 'prevProblem', 'nextProblem')}
            ${check('标点短行', 'Short', 'prevShort', 'nextShort')}
            ${check('引号配对', 'Quote', 'prevQuote', 'nextQuote')}
          </div>
          <p class="silence-note" id="silenceNote" hidden><span>自动检查已暂停（保存或添加缩进后）</span><button type="button" data-doc data-run="check">恢复检查</button></p>
        </div>
        <details class="tools-box" id="toolsPanel" open>
          <summary>${icon('chevron', 'chev')}<span class="section-title">整理</span><span class="hint">均可 Ctrl+Z 撤销</span></summary>
          ${group('段落', [
            tool('merge', '合并段内换行', 'wrap', true, true, '智能识别缩进与标点，合并被硬折行拆断的自然段'),
            tool('dedent', '去除行首缩进', 'outdent', true, true, '去除当前文件所有行的行首缩进，便于统一贴左校对'),
            tool('removeBlankLines', '消除空白行', 'blank', true, false, '移除当前文件全部空白行'),
            tool('blankBeforeChapters', '章节前插空行', 'spacer', true, false, '统一每个章节名前保留恰好一个空行（首章除外）'),
            tool('indent', '添加首行缩进', 'indent', true, true, '批量添加或统一首行缩进（默认两全角空格），完成后自动静音贴左检查')
          ])}
          ${group('文字', [
            tool('t2sFile', '繁体转简体', 'convert', true, true, '支持语境智能与严格纯繁模式，可先打开左右 Diff 预览确认'),
            tool('normalizeEllipsis', '省略号整改', 'ellipsis', true, false, '将连续点号归一为标准省略号，并可一键定位孤立点号'),
            tool('replaceCornerQuotes', '直角引号替换', 'corner', true, false, '将「」转为“”，『』转为‘’'),
            tool('fullwidthToHalfwidth', '全角转半角', 'narrow', true, false, '可选仅转换全角英数（保留中文标点）或转换全部全角字符')
          ])}
          ${group('章节与批量', [
            tool('checkChapters', '检查缺章重复', 'listcheck', true, false, '按分卷检查缺章、重复与乱序，并支持快速跳转定位'),
            tool('unifyChapterNumbers', '章节号转汉字', 'hash', true, false, '将章节行头部的阿拉伯数字统一为中文汉字（正文不变）'),
            tool('batchProcess', '批量整理文件夹', 'batch', false, false, '递归批量执行合并换行→贴左→缩进，自动识码并保留 .bak 备份')
          ])}
        </details>
      </div>
      <div class="org-toc">
        <div class="section">
          <div class="section-head"><h2 class="section-title">目录<span class="count" id="chCount"></span></h2><span class="spacer"></span>
            <button type="button" class="icon-btn" data-doc data-action="locate" aria-label="定位当前章" title="定位当前章">${icon('locate')}</button>
            <button type="button" class="icon-btn" data-doc data-run="prevChapter" aria-label="上一章" title="上一章">${icon('up')}</button>
            <button type="button" class="icon-btn" data-doc data-run="nextChapter" aria-label="下一章" title="下一章">${icon('down')}</button>
          </div>
          <div class="search" id="searchBox">${icon('search')}<input id="search" type="search" placeholder="搜索章节名或编号，回车跳转" aria-label="搜索章节"><button type="button" id="searchClearBtn" class="icon-btn search-clear" data-action="clearSearch" aria-label="清空搜索" title="清空搜索" hidden>${icon('close')}</button></div>
          <div class="toc-progress" id="tocProgress" hidden aria-hidden="true"><div class="toc-progress-fill" id="tocProgressFill"></div></div>
        </div>
        <div id="chapters" class="chapter-list card"><div class="empty">打开文稿后显示章节目录</div></div>
      </div>
    </section>
    <section id="tab-scrape" class="page page-scrape" role="tabpanel" aria-labelledby="scrapeTab" hidden>
      <div class="segmented" role="tablist" aria-label="抓取来源">
        <button type="button" id="pixivSource" data-source="pixiv" role="tab" aria-selected="true" tabindex="0" aria-controls="source-pixiv">${icon('link')}Pixiv 小说</button>
        <button type="button" id="cool18Source" data-source="cool18" role="tab" aria-selected="false" tabindex="-1" aria-controls="source-cool18">${icon('list')}cool18 书屋</button>
      </div>
      <section id="source-pixiv" role="tabpanel" aria-labelledby="pixivSource">
        <div class="status-line card" id="cookieStatusLine"><span class="text"><span class="cookie" id="cookieChip">Cookie 未设置</span></span><span class="proxy-badge" id="pixivProxyBadge" hidden></span><button type="button" class="ghost" data-run="pixivSetCookie">${icon('key')}管理 Cookie</button></div>
        <div class="composer card">
          <div class="input-head"><label class="input-label" for="pixivInput">作品链接或 ID</label><span class="input-meta">单篇 · 系列 · 作者 · Ctrl+Enter 抓取</span><span class="spacer"></span><button type="button" id="pixivClearBtn" class="ghost clear-input-btn" data-action="clearPixivInput" title="清空输入" hidden>${icon('close')}清空</button></div>
          <textarea id="pixivInput" class="link-input" rows="4" spellcheck="false" placeholder="粘贴小说、系列或作者链接，可多行&#10;裸数字按单篇小说 ID 处理"></textarea>
          <p class="preview" id="pixivPreview" aria-live="polite">支持小说、系列和作者链接</p>
          <button type="button" class="primary full" data-task-start data-pixiv-grab>${icon('download')}开始抓取</button>
          <div class="quick">
            <button type="button" data-doc data-task-start data-host="pixivGrabFile" title="抓取当前文件（或选区）中的 Pixiv 链接">${icon('link')}当前文件链接</button>
            <button type="button" data-task-start data-run="pixivGrabUser" title="输入作者 ID 抓取全部作品">${icon('user')}作者全量…</button>
            <button type="button" data-run="pixivOpenOutput" title="打开 Pixiv 输出目录">${icon('folder')}输出目录</button>
          </div>
        </div>
        <div class="section">
          <div class="section-head"><h2 class="section-title">已抓系列<span class="count" id="seriesCount"></span></h2><span class="spacer"></span><button type="button" class="ghost" data-task-start data-run="pixivUpdate">${icon('refresh')}检查更新</button></div>
          <div class="search series-search" id="seriesSearchBox" hidden>${icon('search')}<input id="seriesSearch" type="search" placeholder="筛选已抓系列（书名或作者）" aria-label="筛选已抓系列"><button type="button" id="seriesSearchClearBtn" class="icon-btn search-clear" data-action="clearSeriesSearch" aria-label="清空系列筛选" title="清空筛选" hidden>${icon('close')}</button></div>
          <div id="series" class="series-list card"><div class="empty">还没有已抓系列</div></div>
        </div>
        <details class="options"><summary>${icon('chevron', 'chev')}抓取选项<span class="opt-badge" id="forceGrabBadge" hidden>强制重抓已开</span></summary><div class="options-body"><label class="force-row"><input type="checkbox" id="forceGrab"><span>强制重抓</span></label><p class="force-note">下载成功后备份并替换目标文件；失败时保留原文，旧版目录保留。</p><div class="meta-line" id="pixivMeta"></div></div></details>
      </section>
      <section id="source-cool18" role="tabpanel" aria-labelledby="cool18Source" hidden>
        <div class="status-line card"><span class="text">跟随帖内章节链接爬全本，或按列表顺序批量抓取；同名文件会跳过。</span><span class="proxy-badge" id="cool18ProxyBadge" hidden></span></div>
        <div class="composer card">
          <div class="input-head"><label class="input-label" for="cool18Input">帖子链接或 ID</label><span class="input-meta">单条爬全本 · 多条批量 · Ctrl+Enter 抓取</span><span class="spacer"></span><button type="button" id="cool18ClearBtn" class="ghost clear-input-btn" data-action="clearCool18Input" title="清空输入" hidden>${icon('close')}清空</button></div>
          <textarea id="cool18Input" class="link-input" rows="4" spellcheck="false" placeholder="每行一个帖子链接或 ID&#10;爬全本从第一个输入出发跟随章节链接"></textarea>
          <p class="preview" id="cool18Preview" aria-live="polite">支持帖子链接或 ID，每行一条</p>
          <div class="action-row">
            <button type="button" class="primary" data-task-start data-cool18-deep="true">${icon('download')}爬全本</button>
            <button type="button" class="secondary" data-task-start data-cool18-deep="false">${icon('list')}按列表批量</button>
          </div>
          <div class="quick">
            <button type="button" data-doc data-task-start data-host="cool18GrabFile" title="抓取当前文件（或选区）中的 cool18 链接">${icon('link')}当前文件链接</button>
            <button type="button" data-task-start data-run="cool18Search" title="按关键词搜索 cool18">${icon('search')}搜索…</button>
            <button type="button" data-run="cool18OpenOutput" title="打开 cool18 输出目录">${icon('folder')}输出目录</button>
          </div>
        </div>
        <details class="options"><summary>${icon('chevron', 'chev')}连接与输出</summary><div class="options-body"><div class="meta-line" id="cool18Meta"></div></div></details>
      </section>
    </section>
  </main>
  <footer class="taskbar" id="taskbar">
    <div id="taskProgress" class="progress" role="progressbar" aria-label="抓取进度" hidden><div id="taskProgressFill" class="progress-fill"></div></div>
    <span class="dot" id="taskDot" aria-hidden="true"></span>
    <span id="taskText" role="status" aria-live="polite">就绪</span>
    <button type="button" class="ghost cancel" id="cancelBtn" data-host="pixivCancel" hidden>${icon('close')}取消</button>
    <span class="taskbar-sep" aria-hidden="true"></span>
    <button type="button" class="icon-btn" data-run="showScrapeLog" aria-label="抓取日志" title="抓取日志">${icon('log')}</button>
    <button type="button" class="icon-btn" data-run="showHistory" aria-label="抓取历史" title="抓取历史">${icon('history')}</button>
  </footer>
  <div id="themeHint" class="theme-hint" role="status" aria-live="polite"></div>
</div>
<script nonce="${nonce}">
${script}
</script>
</body>
</html>`;
}

module.exports = { buildPanelHtml };
