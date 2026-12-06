import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
  CONTENT_THEMES,
  codeStyleHref,
  resolveCssColor,
  resolveFrontMatterFontFamily,
  resolveFrontMatterFontSize,
  resolveSectionIndentSize,
  resolveSourceFontSize,
  resolveSplitGap,
  resolveTooltipFontSize,
} from '../shared/theme-registry'

interface HtmlBuildConfig {
  showToolbar: boolean
  useVscodeThemeColor: boolean
  contentTheme: string
  enableFullWidth: boolean
  highlightHeadings: boolean
  showHeadingMarkers: boolean
  sectionIndent: boolean
  sectionIndentSize: number
  markdownPreviewFontFamily: string
  fontSize: string
  sourceFontFamily: string
  // Task 645 — Split View source pane settings; raw setting values, resolved here through the shared
  // resolvers so a hostile value can never reach the inline style.
  sourceFontSize?: string
  // Task 723 — front-matter table font; raw setting values, resolved here like the source pane's.
  frontMatterFontSize?: string
  frontMatterFontFamily?: string
  sourceLineNumbers?: boolean
  sourceHighlightCurrentLine?: boolean
  sourceBackground?: string
  splitGap?: number
  tooltipFontSize?: number
  // The RESOLVED highlight.js style name (theme-registry's resolveCodeStyle — explicit `theme.code`,
  // else the content theme's pairing). Task 431: the host emits the hljs stylesheet link itself so it
  // is loading from the first paint instead of appearing only when Vditor's setCodeTheme runs in
  // after(). Resolved by the caller through the SHARED registry function — never re-derived here.
  codeStyle: string
  allowRemoteImages: boolean
  customCss: string
  externalCss: string
}

export interface HtmlBuildParams {
  toUri: (relativePath: string) => string
  baseHref: string
  cspSource: string
  nonce: string
  theme: 'dark' | 'light'
  config: HtmlBuildConfig
  preRenderedHtml: string | undefined
  // Whether the FULL document has a code block (computed by the caller from document.getText(), NOT the
  // truncated preRenderedHtml — a fence below MAX_PRERENDER_CHARS must still preload hljs). Task 170 bonus.
  docHasCodeFence?: boolean
  savedMode: 'ir' | 'wysiwyg' | 'sv'
  i18nLang: string
  // Task 38: the initial `update`/init payload, pre-serialized + escaped via serializeInitPayload,
  // inlined as a `<script type="application/json" id="vmark-init">` so the webview can boot Vditor
  // synchronously on first paint instead of waiting for the `ready→init` host roundtrip. Undefined
  // for docs that keep the roundtrip (wiki files — need async pageKeys; large docs — avoid doubling
  // the HTML, the prerender teaser already embeds the rendered content).
  initPayload?: string
  // Task 631 F2: the shared toolbar state. A collapsed editor's prerender placeholder is already the
  // collapsed strip height (24 px + 1 px border), so the swap to the live toolbar does not jump.
  toolbarCollapsed?: boolean
  // Task 661: the document is a wiki document (its toolbar carries Go Back and Wiki Pages), so the
  // placeholder switches to the one-row layout at the wiki threshold. Default false.
  wikiNavigation?: boolean
  // Whether this document opens directly in Readonly Preview (defaultMode === 'preview' or
  // remembered Preview toggle). Emits the Preview surface structure in the prerender overlay so
  // first paint matches the live Preview pane without an IR-to-Preview flash.
  openInPreview?: boolean
}

export function sanitizeCss(css: string | undefined): string {
  return (css || '').replace(/<\/style/gi, '')
}

// Does the markdown source hold a highlightable code block? A fenced block (```/~~~, CommonMark allows up
// to 3 leading spaces) or a raw <code>/<pre> HTML tag. Used to gate the hljs preload over the FULL document
// (document.getText()) — NOT the truncated preRenderedHtml, so a fence below MAX_PRERENDER_CHARS still
// preloads hljs (task 170 bonus). Inline `code` (single backticks) is deliberately NOT matched — it isn't
// syntax-highlighted, so it shouldn't pull the 2.1 MB hljs bundle.
export function hasCodeFence(markdown: string): boolean {
  return (
    /^[ \t]{0,3}(`{3,}|~{3,})/m.test(markdown) ||
    /<(?:code|pre)[\s>/]/i.test(markdown)
  )
}

// Task 38: serialize the inline init payload for a `<script type="application/json">` data island.
// Escaping `<` → `<` (valid inside a JSON string) prevents a `</script>` sequence in document
// content from terminating the script element early — the only HTML-injection vector for a
// non-executed JSON script block. The webview reads it with JSON.parse (not eval), so no other escape
// is needed. Keep in sync with the reader in media-src/src/main.ts.
export function serializeInitPayload(payload: unknown): string {
  return JSON.stringify(payload).replace(/</g, '\\u003c')
}

function buildCspMeta(
  cspSource: string,
  nonce: string,
  allowRemoteImages: boolean,
): string {
  const imgSrc = `${cspSource} data: blob:${allowRemoteImages ? ' https:' : ''}`
  return (
    `<meta http-equiv="Content-Security-Policy" content="` +
    `default-src 'none'; ` +
    `img-src ${imgSrc}; ` +
    `media-src ${cspSource} data: blob:; ` +
    `font-src ${cspSource} data:; ` +
    `style-src ${cspSource} 'unsafe-inline'; ` +
    // 'unsafe-eval' is REQUIRED, verified empirically (185/3i): narrowing to 'wasm-unsafe-eval'
    // broke the renderers in the real-VS-Code suite — wavedrom eval()s its relaxed-JSON source,
    // vega-embed compiles expressions via eval/new Function (three.js carries eval too). The
    // WASM engines (d2 TinyGo, viz/plantuml) would be fine with 'wasm-unsafe-eval' alone, so
    // re-attempt the narrowing only if wavedrom/vega ever gain strict-parse modes.
    `script-src 'nonce-${nonce}' ${cspSource} 'unsafe-eval'; ` +
    `connect-src ${cspSource} data:; ` +
    // No blob: — nothing spawns a blob Worker anymore (185/3i): elk runs its in-process fake
    // worker (elk-entry.ts), viz 3.x / plantuml TeaVM are in-process WASM, and `new Worker` is
    // absent from media/dist/main.js. Kept as an explicit directive so a future worker use is a
    // conscious CSP decision, not a script-src fallback.
    `worker-src ${cspSource}; ` +
    `frame-src 'none'; object-src 'none'; base-uri ${cspSource};">`
  )
}

function buildBodyAttrs(config: HtmlBuildConfig): string {
  return (
    `data-use-vscode-theme-color="${config.useVscodeThemeColor ? '1' : '0'}" ` +
    `data-full-width="${config.enableFullWidth ? '1' : '0'}" ` +
    `data-highlight-headings="${config.highlightHeadings ? '1' : '0'}" ` +
    `data-heading-markers="${config.showHeadingMarkers === false ? '0' : '1'}" ` +
    `data-section-indent="${config.sectionIndent ? '1' : '0'}" ` +
    `data-source-line-numbers="${config.sourceLineNumbers === true ? '1' : '0'}" ` +
    `data-source-current-line="${config.sourceHighlightCurrentLine === true ? '1' : '0'}"`
  )
}

/** Task 645: the source pane's size, line height, scale and background variables, only for usable values. */
function sourcePaneStyle(config: HtmlBuildConfig): string {
  let style = ''
  const size = resolveSourceFontSize(config.sourceFontSize)
  if (size)
    style +=
      `;--me-source-font-size:${size.fontSize}` +
      `;--me-source-line-height:${size.lineHeight}` +
      `;--me-source-line-scale:${size.lineScale}`
  const background = resolveCssColor(config.sourceBackground)
  if (background) style += `;--vmde-source-background:${background}`
  return `${style};--vmde-split-gap:${resolveSplitGap(config.splitGap)}px`
}

/** Task 723: the front-matter table font variables, only for usable values (else the table inherits). */
function frontMatterFontStyle(config: HtmlBuildConfig): string {
  let style = ''
  const size = resolveFrontMatterFontSize(config.frontMatterFontSize)
  if (size) style += `;--vmde-fm-font-size:${size}`
  const family = resolveFrontMatterFontFamily(config.frontMatterFontFamily)
  if (family) style += `;--vmde-fm-font-family:${sanitizeFontFamily(family)}`
  return style
}

function sanitizeFontFamily(value: string): string {
  // The value comes from a VS Code setting and is inserted into an inline custom property.
  // Keep normal CSS font stacks (including quoted family names), but prevent it from terminating
  // the declaration or the surrounding HTML/style context.
  return value
    .replace(/[;<>{}\r\n]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .trim()
}

function buildCssStyleTags(externalCss: string, customCss: string): string {
  return (
    `<style id="external-css">${sanitizeCss(externalCss)}</style>` +
    `<style id="custom-css">${sanitizeCss(customCss)}</style>`
  )
}

// Tasks 642 and 661: placeholder heights of the expanded toolbar (the 1 px border is added by the
// toolbar rule, so 35 + 1 = 36 px for one row and 60.4 + 1 = 61.4 px for two rows, the live heights)
// and the measured viewport widths at which the whole sequence fits one row. Wiki documents get the
// overlay too, and their toolbar adds Go Back and Wiki Pages, so it needs 67 px more width.
const PLACEHOLDER_ONE_ROW_PX = 35
const PLACEHOLDER_TWO_ROWS_PX = 60.4
const ONE_ROW_MIN_WIDTH_PX = { wikiOff: 1151, wikiOn: 1218 } as const

function buildPrerenderIndentScript(
  sectionIndent: boolean,
  openInPreview: boolean,
  savedMode: 'ir' | 'wysiwyg' | 'sv',
  nonce: string,
): string {
  if (!sectionIndent) return ''
  if (openInPreview) {
    return `<script nonce="${nonce}">(function(){var p=document.querySelector('#vmde-prerender .vditor-preview > .vditor-reset');if(!p)return;p.setAttribute('data-vmde-indent-root','');var c=p.children,i,e,m,d=0;for(i=0;i<c.length;i++){e=c[i];if(e.tagName==='DIV'&&e.classList.contains('footnotes-defs-div'))continue;m=!e.hasAttribute('data-vmde-raw-heading')&&/^H([1-6])$/.exec(e.tagName);if(m)d=Math.min(+m[1]-1,5);if(d)e.setAttribute('data-vmde-indent',String(d))}})();</script>`
  }
  if (savedMode === 'sv') return ''
  return `<script nonce="${nonce}">(function(){var p=document.querySelector('#vmde-prerender pre.vditor-reset');if(!p)return;p.setAttribute('data-vmde-indent-root','');var b=[],c=p.children,i,k,e,m;for(i=0;i<c.length;i++)if(c[i].hasAttribute('data-block'))b.push(c[i]);var x=[],o=[];for(i=0;i<b.length;i++){if(b[i].getAttribute('data-type')!=='html-block')continue;var q=b[i].querySelector('pre code'),s=q?q.textContent:'',r=/<(\\/?)details\\b[^>]*>/gi;while((m=r.exec(s))){if(!m[1]){o.push(i);continue}var a=o.pop();if(a===undefined||a===i)continue;for(k=a+1;k<i;k++)x[k]=1}}var d=0;for(i=0;i<b.length;i++){e=b[i];var t=e.getAttribute('data-type');if(t==='footnotes-block'||t==='link-ref-defs-block')continue;m=!x[i]&&/^H([1-6])$/.exec(e.tagName);if(m)d=Math.min(+m[1]-1,5);if(d)e.setAttribute('data-vmde-indent',String(d))}})();</script>`
}

function buildPrerenderOverlay(
  preRenderedHtml: string | undefined,
  theme: 'dark' | 'light',
  savedMode: 'ir' | 'wysiwyg' | 'sv',
  showToolbar: boolean,
  toolbarCollapsed: boolean,
  wikiNavigation: boolean,
  nonce: string,
  toUri: (path: string) => string,
  sectionIndent: boolean,
  openInPreview: boolean,
): {
  overlay: string
  themeLink: string
  style: string
  scrollScript: string
} {
  if (!preRenderedHtml) {
    return { overlay: '', themeLink: '', style: '', scrollScript: '' }
  }

  const innerClass = savedMode === 'wysiwyg' ? 'vditor-wysiwyg' : 'vditor-ir'
  const toolbar = showToolbar
    ? `<div class="vditor-toolbar vditor-toolbar--pin" style="min-height:${toolbarCollapsed ? 24 : PLACEHOLDER_TWO_ROWS_PX}px;box-sizing:content-box;padding-top:0;padding-bottom:0;"></div>`
    : ''
  const spinner =
    '<span id="vmde-prerender-spinner" title="VMDE: rendering…" aria-hidden="true"></span>'

  // Readonly Preview opens directly onto `.vditor-preview > .vditor-reset` under
  // `.vditor-content[data-vmde-source-pane="hidden"]` so first paint matches live Preview CSS.
  const contentHtml = openInPreview
    ? `<div class="vditor-content" data-vmde-source-pane="hidden"><div class="vditor-preview" style="display:block"><div class="vditor-reset">${preRenderedHtml}</div></div></div>`
    : `<div class="vditor-content"><div class="${innerClass}"><pre class="vditor-reset">${preRenderedHtml}</pre></div></div>`

  const overlay = `<div id="vmde-prerender" class="vditor${
    theme === 'dark' ? ' vditor--dark' : ''
  }" style="height:100%" aria-hidden="true">${toolbar}${spinner}${contentHtml}</div>`

  const themeLink = `<link id="vditorContentTheme" href="${toUri(
    `media/vditor/dist/css/content-theme/${theme === 'dark' ? 'dark' : 'light'}.css`,
  )}" rel="stylesheet">`

  // Background is transparent so the (theme-correct) body background shows through:
  // for a forced GitHub theme (task 82) the body is the GitHub canvas, for `auto`
  // it's --vscode-editor-background — either way no light/dark flash before swap.
  // Task 642: the expanded toolbar is one row (35 px + the 1 px border) above the editor width at
  // which the whole sequence fits (per document: wiki documents need more), and two rows (60.4 px +
  // border) below it. The inline min-height is
  // the two-row value; a width media query lowers it to the one-row value above the threshold. The
  // collapsed strip is always one 24 px row, so it gets no override.
  const oneRowRule =
    toolbarCollapsed || !showToolbar
      ? ''
      : `@media (min-width:${wikiNavigation ? ONE_ROW_MIN_WIDTH_PX.wikiOn : ONE_ROW_MIN_WIDTH_PX.wikiOff}px){#vmde-prerender .vditor-toolbar--pin{min-height:${PLACEHOLDER_ONE_ROW_PX}px !important;}}`
  const style = `<style>${oneRowRule}#vmde-prerender{position:absolute;inset:0;overflow:hidden;z-index:5;box-sizing:border-box;background:transparent;}#vmde-prerender-spinner{position:absolute;top:9px;right:12px;width:14px;height:14px;box-sizing:border-box;border:2px solid var(--vscode-foreground,#888);border-top-color:transparent;border-radius:50%;opacity:.3;z-index:6;pointer-events:none;animation:vmde-spin .8s linear infinite;}@keyframes vmde-spin{to{transform:rotate(360deg);}}</style>`

  // Prepaint scroll capture: accumulate the user's wheel/key scroll over the static
  // teaser (before the live editor mounts) so the editor opens at the scrolled
  // position. `stopKeys` removes ONLY the keydown listener — the bridge calls it the
  // moment the editor mounts so the user's editor keystrokes (notably Space, which
  // the teaser reads as PageDown) are not misread as scroll intent. `stop` removes
  // everything when the bridge window ends.
  const scrollScript = `<script nonce="${nonce}">(function(){var s={intent:0,active:true};window.__vmdeScroll=s;function w(e){if(s.active)s.intent=Math.max(0,s.intent+(e.deltaY||0));}function k(e){if(!s.active)return;var vh=window.innerHeight||800,d=0;switch(e.key){case 'PageDown':case ' ':d=vh*0.9;break;case 'PageUp':d=-vh*0.9;break;case 'ArrowDown':d=48;break;case 'ArrowUp':d=-48;break;case 'End':d=1e7;break;case 'Home':s.intent=0;return;default:return;}s.intent=Math.max(0,s.intent+d);}window.addEventListener('wheel',w,{passive:true});window.addEventListener('keydown',k);s.stopKeys=function(){window.removeEventListener('keydown',k);};s.stop=function(){s.active=false;window.removeEventListener('wheel',w);window.removeEventListener('keydown',k);};})();</script>`

  // Real-VS-Code parity test only: retain the otherwise ephemeral overlay long enough
  // to compare it with the mounted editor. This process variable is never set in a
  // normal extension host, so it cannot alter a user's open path.
  const testHoldScript = process.env.VMDE_PRERENDER_PARITY_HOLD
    ? `<script nonce="${nonce}">window.__vmdeHoldPrerender=true;</script>`
    : ''

  // Task 649: mark the overlay with the same depth rule section-indent.ts applies to the live editor
  // (depth = heading level - 1, footnote/link-ref blocks at the end stay at 0), so the swap shows no
  // horizontal shift. Split's source pane is not indented, so a saved Split mode gets no marks.
  // Task 660: this script mirrors describeEditSurface there, so it also walks only the `data-block`
  // children and gives the blocks between a paired `<details>` and `</details>` html-block no heading
  // level. Lute splits a Details element into sibling blocks in IR and WYSIWYG, so without this
  // pairing a heading inside it indented the overlay and the live editor then dropped it back. The
  // pairing reads each html-block's first `pre code` text with a stack (an unmatched tag, or an open
  // and a close in one block, pairs nothing); test/backend/overlay-indent-script.test.ts runs this
  // text on real Lute output and compares it with the live controller, since the two share no source.
  const indentScript = buildPrerenderIndentScript(
    sectionIndent,
    openInPreview,
    savedMode,
    nonce,
  )

  return {
    overlay,
    themeLink,
    style,
    scrollScript: testHoldScript + indentScript + scrollScript,
  }
}

// Rendering theme (task 82): the file-backed content themes. Each ships a vendored
// stylesheet targeting `.markdown-body`; all are emitted as <link>s and all but the
// active one are `disabled`, so exactly one applies. The webview flips `link.disabled`
// + the body `markdown-body` class live (applyContentTheme). `auto` = none active.
// Derived from the single-source theme registry (task 84) — add a theme by adding ONE
// row in src/theme-registry.ts; everything else (mode, code pairing, font default,
// this map, the manifest enum) follows from it.
const CONTENT_THEME_FILES: Record<string, string> = Object.fromEntries(
  CONTENT_THEMES.map((t) => [t.value, t.file]),
)

function buildContentThemeLinks(
  toUri: (path: string) => string,
  contentTheme: string,
): string {
  return Object.entries(CONTENT_THEME_FILES)
    .map(
      ([value, file]) =>
        `<link id="ct-${value}" rel="stylesheet" href="${toUri(file)}"${
          value === contentTheme ? '' : ' disabled'
        }>`,
    )
    .join('')
}

// Cache-buster for webview resources. VS Code's vscode-webview:// URI caches by path —
// without a query param, a reinstalled extension serves stale JS/CSS until the user
// manually reloads the window. Keyed on the main.js content hash so it busts on every build.
const CACHE_BUST = (() => {
  try {
    const h = createHash('md5')
    h.update(readFileSync(join(__dirname, '..', 'media', 'dist', 'main.js')))
    h.update(readFileSync(join(__dirname, '..', 'media', 'dist', 'main.css')))
    return `?v=${h.digest('hex').slice(0, 8)}`
  } catch {
    return ''
  }
})()

export function buildWebviewHtml(params: HtmlBuildParams): string {
  const {
    toUri,
    baseHref,
    cspSource,
    nonce,
    theme,
    config,
    savedMode,
    i18nLang,
  } = params

  const jsFiles = ['media/dist/main.js'].map(toUri)
  // Vditor's index.css is loaded as its OWN <link> (not bundled into main.css) so the editor
  // uses the SAME single, build.mjs-patched media/ copy the harness + export load — no
  // bundled-vs-copied drift (ADR-0004). MUST precede main.css so our bundle still wins ties.
  const cssFiles = ['media/vditor/dist/index.css', 'media/dist/main.css'].map(
    toUri,
  )
  const iconScript = toUri('media/vditor-icons.js')
  const i18nScript = toUri(`media/vditor/dist/js/i18n/${i18nLang}.js`)
  // Preload highlight.js BEFORE main.js, but only when the document actually has a code block (task
  // 145 follow-up). Measured: with hljs lazy-loaded from the webview, its 2.1 MB script EXECUTION is
  // starved behind the synchronous diagram-render burst on the single main thread, so code colouring
  // landed ~4 s in. Loading it here (same ids as Vditor's highlightRender + our ensureHljsLoaded, so
  // both dedupe) makes window.hljs ready before the burst → Vditor colours code blocks as soon as it
  // renders them. Gated on a code fence so no-code docs don't pay the 2.1 MB. The gate scans the FULL
  // document (docHasCodeFence, from document.getText()) — NOT the preRenderedHtml, which lute-host
  // truncates at MAX_PRERENDER_CHARS, so a fence below the cut-off was missed and fell back to the slow
  // defer path (task 170 bonus). Falls back to the old truncated-HTML probe if the caller omits the flag.
  const docHasCode =
    params.docHasCodeFence ??
    (typeof params.preRenderedHtml === 'string' &&
      /<code|language-/.test(params.preRenderedHtml))
  const hljsMain = toUri('media/vditor/dist/js/highlight.js/highlight.min.js')
  const hljsThird = toUri(
    'media/vditor/dist/js/highlight.js/third-languages.js',
  )
  const hljsPreload = docHasCode
    ? `<script nonce="${nonce}" id="vditorHljsScript" src="${hljsMain}?v=11.7.0"></script>\n` +
      `\t\t\t\t<script nonce="${nonce}" id="vditorHljsThirdScript" src="${hljsThird}?v=1.0.1"></script>`
    : ''
  // Task 38: inline init payload (must precede main.js so it's in the DOM when main.js reads it).
  // type="application/json" → non-executed data island; main.js parses it with JSON.parse.
  const initPayloadTag = params.initPayload
    ? `<script type="application/json" id="vmark-init" nonce="${nonce}">${params.initPayload}</script>`
    : ''

  // Task 431 — ship the highlight.js stylesheet in the initial HTML. Vditor otherwise creates this link
  // for the first time at runtime, inside after() (setCodeTheme → addStyle), and does not await its
  // load — while observeCodeSource tags `.hljs` onto code elements immediately, so the class can be on
  // before the sheet that colours it has arrived.
  //   • The id and href must be EXACTLY what setCodeTheme would build (`${cdn}/dist/js/highlight.js/
  //     styles/${style}.min.css`, no cache-bust suffix): it compares the raw href attribute and
  //     REMOVES + re-adds the link on a mismatch, which would recreate the flash instead of closing it.
  //     Hence codeStyleHref + the shared resolveCodeStyle — see theme-registry.ts.
  //   • NOT gated on docHasCodeFence, deliberately: that predicate matches fences and raw <code>/<pre>
  //     but NOT YAML frontmatter, and a frontmatter-only file is exactly the case task 427 reports. The
  //     cost of being ungated is one small local stylesheet (no remote fetch — task 39), which is the
  //     cheaper mistake than leaving the reported case unstyled.
  const hljsStyleLink = `<link id="vditorHljsStyle" rel="stylesheet" type="text/css" href="${codeStyleHref(
    toUri('media/vditor'),
    config.codeStyle,
  )}">`

  const cspMeta = buildCspMeta(cspSource, nonce, config.allowRemoteImages)
  const bodyAttrs = buildBodyAttrs(config)
  const cssStyleTags = buildCssStyleTags(config.externalCss, config.customCss)
  const contentTheme = config.contentTheme || 'auto'
  const contentThemeLinks = buildContentThemeLinks(toUri, contentTheme)
  // The class the content-theme stylesheets target (github-markdown-css and the
  // material/vscode themes). Present for EVERY named theme so the prerender teaser
  // (a static .vditor-reset under <body>) is themed from the first paint — otherwise
  // a non-github theme flashes Vditor's default palette until applyContentTheme adds
  // the class at runtime. `auto` keeps no class (the VS Code-colour path).
  const bodyClass = contentTheme !== 'auto' ? ' class="markdown-body"' : ''

  // Instant-preview teaser is ALWAYS ON (the advanced.instantPreview opt-out was removed 2026-07-01).
  const prerender = buildPrerenderOverlay(
    params.preRenderedHtml,
    theme,
    savedMode,
    config.showToolbar,
    params.toolbarCollapsed === true,
    params.wikiNavigation === true,
    nonce,
    toUri,
    config.sectionIndent,
    params.openInPreview === true,
  )

  return (
    `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				${cspMeta}

				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<base href="${baseHref}" />


				${cssFiles.map((f) => `<link href="${f}${CACHE_BUST}" rel="stylesheet">`).join('\n')}

				<title>VMDE</title>
      ` +
    // Order matters: prerender.themeLink is Vditor's own content-theme palette
    // (content-theme/{light,dark}.css), which targets `.vditor-reset` at the same
    // specificity (0,1,1) as github-markdown-css's `.markdown-body …` rules. The
    // vendored github CSS carries no `!important`, so it only wins the ties when it
    // loads AFTER Vditor's. setContentTheme() no-ops at runtime (href === cssPath),
    // so this static order holds. User CSS (cssStyleTags) stays last to win over all.
    prerender.themeLink +
    contentThemeLinks +
    // Before the user CSS (which must stay last) and after the content themes — the same slot Vditor's
    // own runtime insertion would land in relative to them (it appends to <head>).
    hljsStyleLink +
    cssStyleTags +
    prerender.style +
    `
			</head>
			<body ${bodyAttrs}${bodyClass} style="--me-font-size:${config.fontSize};--me-markdown-preview-font-family:${sanitizeFontFamily(config.markdownPreviewFontFamily)};--me-source-font-family:${sanitizeFontFamily(config.sourceFontFamily)};--vmde-section-indent-step:${resolveSectionIndentSize(config.sectionIndentSize)}px;--vmde-tooltip-font-size:${resolveTooltipFontSize(config.tooltipFontSize)}${sourcePaneStyle(config)}${frontMatterFontStyle(config)}">
				<div id="app"></div>
				${prerender.overlay}
				${prerender.scrollScript}

				<script nonce="${nonce}" id="vditorI18nScript${i18nLang}" src="${i18nScript}"></script>
				<script nonce="${nonce}" id="vditorIconScript" src="${iconScript}"></script>
				${hljsPreload}
				${initPayloadTag}
				${jsFiles.map((f) => `<script nonce="${nonce}" src="${f}${CACHE_BUST}"></script>`).join('\n')}
			</body>
			</html>`
  )
}
