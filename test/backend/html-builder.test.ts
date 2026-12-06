import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildWebviewHtml,
  hasCodeFence,
  sanitizeCss,
  serializeInitPayload,
  type HtmlBuildParams,
} from '../../src/webview-host/html-builder'

const NONCE = 'testNonce1234567890abcdef12345678'
const CSP_SRC = 'vscode-resource:'

function defaults(overrides: Partial<HtmlBuildParams> = {}): HtmlBuildParams {
  return {
    toUri: (f) => `https://ext/${f}`,
    baseHref: 'https://ext/workspace/',
    cspSource: CSP_SRC,
    nonce: NONCE,
    theme: 'light',
    config: {
      showToolbar: true,
      useVscodeThemeColor: true,
      contentTheme: 'auto',
      enableFullWidth: false,
      highlightHeadings: true,
      showHeadingMarkers: true,
      sectionIndent: false,
      sectionIndentSize: 24,
      markdownPreviewFontFamily:
        "-apple-system, BlinkMacSystemFont, 'Segoe WPC', 'Segoe UI', system-ui, 'Ubuntu', 'Droid Sans', sans-serif",
      fontSize: 'var(--vscode-editor-font-size, 14px)',
      sourceFontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      codeStyle: 'github',
      allowRemoteImages: false,
      customCss: '',
      externalCss: '',
    },
    preRenderedHtml: undefined,
    savedMode: 'ir',
    i18nLang: 'en_US',
    ...overrides,
  }
}

function cspContent(html: string): string {
  return /content="([^"]*default-src[^"]*)"/.exec(html)?.[1] ?? ''
}

function imgSrcDirective(html: string): string {
  return /img-src ([^;]*);/.exec(cspContent(html))?.[1] ?? ''
}

afterEach(() => vi.unstubAllEnvs())

describe('buildWebviewHtml', () => {
  describe('CSP', () => {
    it('emits default-src none scoped to cspSource', () => {
      const html = buildWebviewHtml(defaults())
      const csp = cspContent(html)
      expect(csp).toContain("default-src 'none'")
      expect(csp).toContain(CSP_SRC)
    })

    it('omits remote https: from img-src by default', () => {
      const html = buildWebviewHtml(defaults())
      const img = imgSrcDirective(html)
      expect(img).not.toContain('https:')
      expect(img).toContain('data:')
      expect(img).toContain('blob:')
      expect(img).toContain(CSP_SRC)
    })

    it('allows remote https: when allowRemoteImages is on', () => {
      const html = buildWebviewHtml(
        defaults({
          config: { ...defaults().config, allowRemoteImages: true },
        }),
      )
      expect(imgSrcDirective(html)).toContain('https:')
    })

    it('puts the nonce on every script tag and in script-src', () => {
      const html = buildWebviewHtml(defaults())
      expect(cspContent(html)).toContain(`'nonce-${NONCE}'`)
      const scripts = html.match(/<script[^>]*>/g) || []
      expect(scripts.length).toBeGreaterThanOrEqual(2)
      for (const tag of scripts) {
        expect(tag).toContain(`nonce="${NONCE}"`)
      }
    })

    it('hardens frame-src, object-src, and base-uri', () => {
      const csp = cspContent(buildWebviewHtml(defaults()))
      expect(csp).toContain("frame-src 'none'")
      expect(csp).toContain("object-src 'none'")
      expect(csp).toContain('base-uri')
    })
  })

  describe('prerender overlay', () => {
    it('omits overlay when preRenderedHtml is undefined', () => {
      const html = buildWebviewHtml(defaults({ preRenderedHtml: undefined }))
      expect(html).not.toContain('vmde-prerender')
      expect(html).not.toContain('vditorContentTheme')
    })

    it('includes overlay when preRenderedHtml is provided', () => {
      const html = buildWebviewHtml(
        defaults({ preRenderedHtml: '<h1>Hello</h1>' }),
      )
      expect(html).toContain('id="vmde-prerender"')
      expect(html).toContain('Hello')
      expect(html).toContain('id="vditorContentTheme"')
      expect(html).toContain('vmde-prerender-spinner')
    })

    it('emits the prerender hold only for the real-webview parity test', () => {
      const params = defaults({ preRenderedHtml: '<p>test</p>' })
      expect(buildWebviewHtml(params)).not.toContain('__vmdeHoldPrerender')

      vi.stubEnv('VMDE_PRERENDER_PARITY_HOLD', '1')
      expect(buildWebviewHtml(params)).toContain('__vmdeHoldPrerender=true')
    })

    it('uses vditor-ir class for IR mode', () => {
      const html = buildWebviewHtml(
        defaults({ preRenderedHtml: '<p>test</p>', savedMode: 'ir' }),
      )
      expect(html).toContain('vditor-ir')
      expect(html).not.toContain('vditor-wysiwyg')
    })

    it('uses vditor-wysiwyg class for WYSIWYG mode', () => {
      const html = buildWebviewHtml(
        defaults({ preRenderedHtml: '<p>test</p>', savedMode: 'wysiwyg' }),
      )
      expect(html).toContain('vditor-wysiwyg')
    })

    it('uses Readonly Preview surface structure when openInPreview is true', () => {
      const html = buildWebviewHtml(
        defaults({
          preRenderedHtml: '<h1>Preview</h1><p>body</p>',
          savedMode: 'sv',
          openInPreview: true,
        }),
      )
      expect(html).toContain(
        '<div class="vditor-content" data-vmde-source-pane="hidden"><div class="vditor-preview" style="display:block"><div class="vditor-reset"><h1>Preview</h1><p>body</p></div></div></div>',
      )
      expect(html).not.toContain('vditor-ir')
      expect(html).not.toContain('vditor-wysiwyg')
    })

    it('emits Preview section-indent script when openInPreview and sectionIndent are true', () => {
      const html = buildWebviewHtml(
        defaults({
          preRenderedHtml: '<h1>Preview</h1><p>body</p>',
          savedMode: 'sv',
          openInPreview: true,
          config: { ...defaults().config, sectionIndent: true },
        }),
      )
      expect(html).toContain('#vmde-prerender .vditor-preview > .vditor-reset')
      expect(html).toContain('data-vmde-indent-root')
    })

    it('adds vditor--dark class in dark theme', () => {
      const html = buildWebviewHtml(
        defaults({ preRenderedHtml: '<p>dark</p>', theme: 'dark' }),
      )
      expect(html).toContain('vditor--dark')
    })

    it('includes scroll capture script when overlay is present', () => {
      const html = buildWebviewHtml(
        defaults({ preRenderedHtml: '<p>scroll</p>' }),
      )
      expect(html).toContain('__vmdeScroll')
      expect(html).toContain(`nonce="${NONCE}"`)
      // Exposes stopKeys so the bridge can drop keydown capture the moment the
      // editor mounts (else a Space in the editor is read as a PageDown scroll).
      expect(html).toContain('stopKeys')
    })

    it('includes toolbar placeholder when showToolbar is true', () => {
      const html = buildWebviewHtml(defaults({ preRenderedHtml: '<p>tb</p>' }))
      expect(html).toContain('vditor-toolbar')
      // Task 661: two rows paint 60.4 px + the 1 px border = the 61.4 px live height; one row is
      // 35 px above the no-wiki threshold (1151 px).
      expect(html).toContain('min-height:60.4px')
      expect(html).not.toContain('min-height:61px')
      expect(html).toContain(
        '@media (min-width:1151px){#vmde-prerender .vditor-toolbar--pin{min-height:35px !important;}}',
      )
      expect(html).not.toContain('min-height:70px')
    })

    it('uses the wiki-off one-row threshold when the flag is omitted or false (Task 661)', () => {
      for (const wikiNavigation of [undefined, false]) {
        const html = buildWebviewHtml(
          defaults({ preRenderedHtml: '<p>tb</p>', wikiNavigation }),
        )
        expect(html).toContain('@media (min-width:1151px)')
        expect(html).not.toContain('min-width:1218px')
      }
    })

    it('uses the wiki one-row threshold for wiki documents (Task 661)', () => {
      const html = buildWebviewHtml(
        defaults({ preRenderedHtml: '<p>tb</p>', wikiNavigation: true }),
      )
      expect(html).toContain(
        '@media (min-width:1218px){#vmde-prerender .vditor-toolbar--pin{min-height:35px !important;}}',
      )
      expect(html).not.toContain('min-width:1151px')
    })

    it('sizes the placeholder as the collapsed strip when the shared state is collapsed (Task 631 F2)', () => {
      for (const wikiNavigation of [false, true]) {
        const html = buildWebviewHtml(
          defaults({
            preRenderedHtml: '<p>tb</p>',
            toolbarCollapsed: true,
            wikiNavigation,
          }),
        )
        expect(html).toContain('min-height:24px')
        expect(html).not.toContain('min-height:60.4px')
        expect(html).not.toContain('@media (min-width:1151px)')
        expect(html).not.toContain('@media (min-width:1218px)')
      }
    })

    it('emits no placeholder or width rule without a pre-rendered overlay (Task 661)', () => {
      for (const wikiNavigation of [false, true]) {
        const html = buildWebviewHtml(
          defaults({ preRenderedHtml: undefined, wikiNavigation }),
        )
        expect(html).not.toContain('vmde-prerender')
        expect(html).not.toContain('@media (min-width:1151px)')
        expect(html).not.toContain('@media (min-width:1218px)')
      }
    })

    it('omits toolbar placeholder when showToolbar is false', () => {
      const html = buildWebviewHtml(
        defaults({
          preRenderedHtml: '<p>tb</p>',
          config: { ...defaults().config, showToolbar: false },
        }),
      )
      expect(html).not.toContain('vditor-toolbar')
    })
  })

  describe('body attributes', () => {
    it('sets data-use-vscode-theme-color from config', () => {
      const html = buildWebviewHtml(
        defaults({
          config: { ...defaults().config, useVscodeThemeColor: true },
        }),
      )
      expect(html).toContain('data-use-vscode-theme-color="1"')
    })

    it('emits the Markdown Preview font family for the auto path', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            markdownPreviewFontFamily: 'Arial, sans-serif',
          },
        }),
      )
      expect(html).toContain(
        '--me-markdown-preview-font-family:Arial, sans-serif',
      )
    })

    it('keeps font-family quotes inside the style attribute', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            markdownPreviewFontFamily: '"Preview Font", sans-serif',
          },
        }),
      )
      expect(html).toContain(
        '--me-markdown-preview-font-family:&quot;Preview Font&quot;, sans-serif',
      )
      expect(html).not.toContain(
        '--me-markdown-preview-font-family:"Preview Font", sans-serif',
      )
    })

    it('enables the matching GitHub theme link + markdown-body class (task 82)', () => {
      const html = buildWebviewHtml(
        defaults({
          config: { ...defaults().config, contentTheme: 'github-dark' },
        }),
      )
      // the dark link is active (not disabled), the others disabled
      expect(html).toMatch(
        /<link id="ct-github-dark"[^>]*github-markdown-dark\.css"\s*>/,
      )
      expect(html).toMatch(/<link id="ct-github-light"[^>]*disabled>/)
      expect(html).toMatch(/<link id="ct-material-dark"[^>]*disabled>/)
      // the class the theme stylesheets target
      expect(html).toMatch(/<body[^>]*class="markdown-body"/)
    })

    it('disables all content-theme links and omits markdown-body for auto', () => {
      const html = buildWebviewHtml(defaults())
      expect(html).toMatch(/<link id="ct-github-light"[^>]*disabled>/)
      expect(html).toMatch(/<link id="ct-github-dark"[^>]*disabled>/)
      expect(html).toMatch(/<link id="ct-material-dark"[^>]*disabled>/)
      expect(html).not.toContain('class="markdown-body"')
    })

    // The markdown-body class must be in the SERVER HTML for every named theme (not
    // just github) so the prerender teaser is themed from first paint — A1.
    it('emits the markdown-body class for non-github named themes too (task 82 / A1)', () => {
      for (const ct of [
        'material-dark',
        'vscode-light-2026',
        'vscode-dark-2026',
      ]) {
        const html = buildWebviewHtml(
          defaults({ config: { ...defaults().config, contentTheme: ct } }),
        )
        expect(html).toMatch(/<body[^>]*class="markdown-body"/)
        expect(html).toMatch(new RegExp(`<link id="ct-${ct}"[^>]*\\.css"\\s*>`))
      }
    })

    it('sets data-full-width from config', () => {
      const html = buildWebviewHtml(
        defaults({
          config: { ...defaults().config, enableFullWidth: true },
        }),
      )
      expect(html).toContain('data-full-width="1"')
    })

    it('sets data-heading-markers="0" when disabled', () => {
      const html = buildWebviewHtml(
        defaults({
          config: { ...defaults().config, showHeadingMarkers: false },
        }),
      )
      expect(html).toContain('data-heading-markers="0"')
    })

    it('emits --me-source-font-family with quotes escaped inside the style attribute (task 634)', () => {
      const html = buildWebviewHtml(defaults())
      expect(html).toContain(
        '--me-source-font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, &quot;Liberation Mono&quot;, monospace',
      )
    })

    it('neutralises a hostile source font family (task 634)', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            sourceFontFamily: 'x;}</style><script>alert(1)</script>',
          },
        }),
      )
      expect(html).not.toContain('<script>alert(1)')
      expect(html).not.toContain('--me-source-font-family:x;')
      expect(html).toContain('--me-source-font-family:x   /style  script')
    })

    it('emits the Split View source pane attributes and variables from config (task 645)', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            sourceFontSize: '18px',
            sourceLineNumbers: true,
            sourceHighlightCurrentLine: true,
            sourceBackground: '#102030',
            splitGap: 24,
          },
        }),
      )
      expect(html).toContain('data-source-line-numbers="1"')
      expect(html).toContain('data-source-current-line="1"')
      expect(html).toContain('--me-source-font-size:18px')
      expect(html).toContain('--me-source-line-height:28px')
      expect(html).toContain('--vmde-source-background:#102030')
      expect(html).toContain('--vmde-split-gap:24px')
    })

    it("keeps today's layout when the source pane config is omitted (task 645)", () => {
      const html = buildWebviewHtml(defaults())
      expect(html).toContain('data-source-line-numbers="0"')
      expect(html).toContain('data-source-current-line="0"')
      expect(html).toContain('--vmde-split-gap:0px')
      expect(html).not.toContain('--me-source-font-size')
      expect(html).not.toContain('--me-source-line-height')
      expect(html).not.toContain('--me-source-line-scale')
      expect(html).not.toContain('--vmde-source-background')
    })

    it('neutralises hostile source pane values (task 645)', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            sourceFontSize: '18px;}</style><script>alert(2)</script>',
            sourceBackground: 'red;}</style><script>alert(3)</script>',
            splitGap: Number.NaN,
          },
        }),
      )
      expect(html).not.toContain('<script>alert(2)')
      expect(html).not.toContain('<script>alert(3)')
      expect(html).not.toContain('--me-source-font-size')
      expect(html).not.toContain('--vmde-source-background')
      expect(html).toContain('--vmde-split-gap:0px')
    })

    it('emits the front-matter table font variables only for usable values (task 723)', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            frontMatterFontSize: '20px',
            frontMatterFontFamily: 'Fira Code, monospace',
          },
        }),
      )
      expect(html).toContain('--vmde-fm-font-size:20px')
      expect(html).toContain('--vmde-fm-font-family:Fira Code, monospace')
      const plain = buildWebviewHtml(defaults())
      expect(plain).not.toContain('--vmde-fm-font-size')
      expect(plain).not.toContain('--vmde-fm-font-family')
      const editor = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            frontMatterFontSize: 'editor',
            frontMatterFontFamily: '',
          },
        }),
      )
      expect(editor).not.toContain('--vmde-fm-font-size')
      expect(editor).not.toContain('--vmde-fm-font-family')
    })

    it('neutralises hostile front-matter font values (task 723)', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            frontMatterFontSize: '18px;}</style><script>alert(4)</script>',
            frontMatterFontFamily: 'x;}</style><script>alert(5)</script>',
          },
        }),
      )
      expect(html).not.toContain('<script>alert(4)')
      expect(html).not.toContain('<script>alert(5)')
      expect(html).not.toContain('--vmde-fm-font-size')
      expect(html).not.toContain('--vmde-fm-font-family')
    })

    it('sets --me-font-size from config.fontSize', () => {
      const html = buildWebviewHtml(
        defaults({ config: { ...defaults().config, fontSize: '18px' } }),
      )
      expect(html).toContain('--me-font-size:18px')
    })
  })

  describe('assets and structure', () => {
    it('renders main.js and main.css', () => {
      const html = buildWebviewHtml(defaults())
      expect(html).toMatch(/src="[^"]*main\.js[^"]*"/)
      expect(html).toMatch(/href="[^"]*main\.css[^"]*"/)
    })

    it('loads i18n bundle before main.js', () => {
      const html = buildWebviewHtml(defaults())
      expect(html).toContain('i18n/en_US.js')
      expect(html.indexOf('en_US.js')).toBeLessThan(html.indexOf('main.js'))
    })

    it('loads the icon sprite script', () => {
      const html = buildWebviewHtml(defaults())
      expect(html).toContain('vditor-icons.js')
      expect(html).toContain('id="vditorIconScript"')
    })

    it('sets the base href', () => {
      const html = buildWebviewHtml(defaults({ baseHref: 'https://x/dir/' }))
      expect(html).toContain('<base href="https://x/dir/"')
    })
  })

  describe('CSS injection', () => {
    it('includes external-css and custom-css style tags', () => {
      const html = buildWebviewHtml(
        defaults({
          config: {
            ...defaults().config,
            customCss: '/* custom */',
            externalCss: '/* external */',
          },
        }),
      )
      expect(html).toContain('<style id="external-css">')
      expect(html).toContain('/* external */')
      expect(html).toContain('<style id="custom-css">')
      expect(html).toContain('/* custom */')
    })

    it('external-css loads before custom-css so custom wins cascade', () => {
      const html = buildWebviewHtml(defaults())
      expect(html.indexOf('id="external-css"')).toBeLessThan(
        html.indexOf('id="custom-css"'),
      )
    })
  })
})

describe('hasCodeFence (hljs preload gate, task 170 bonus)', () => {
  it('matches a fenced code block (```/~~~, up to 3 leading spaces)', () => {
    expect(hasCodeFence('# hi\n\n```js\nconst x = 1\n```\n')).toBe(true)
    expect(hasCodeFence('text\n~~~\nplain\n~~~')).toBe(true)
    expect(hasCodeFence('   ```py\npass\n```')).toBe(true) // 3-space indent is still a fence
  })
  it('matches a raw <code>/<pre> HTML tag', () => {
    expect(hasCodeFence('a <code>x</code> b')).toBe(true)
    expect(hasCodeFence('<pre>block</pre>')).toBe(true)
  })
  it('does NOT match inline single-backtick code or plain prose', () => {
    expect(hasCodeFence('just some `inline` code and prose')).toBe(false)
    expect(hasCodeFence('# heading\n\nno code at all')).toBe(false)
    expect(hasCodeFence('')).toBe(false)
  })
  it('finds a fence far below a 10k-char prefix (the truncation bug it fixes)', () => {
    const doc = `${'filler paragraph line\n'.repeat(2000)}\n\`\`\`js\ncode\n\`\`\``
    expect(doc.length).toBeGreaterThan(10_000)
    expect(hasCodeFence(doc)).toBe(true)
  })
})

describe('hljs preload gate', () => {
  const hasHljs = (html: string) => html.includes('id="vditorHljsScript"')
  it('preloads hljs when docHasCodeFence is true', () => {
    expect(hasHljs(buildWebviewHtml(defaults({ docHasCodeFence: true })))).toBe(
      true,
    )
  })
  it('omits the hljs preload when docHasCodeFence is false', () => {
    expect(
      hasHljs(buildWebviewHtml(defaults({ docHasCodeFence: false }))),
    ).toBe(false)
  })
  it('preloads from the FULL-doc flag even when the truncated preRenderedHtml has no code (bug fix)', () => {
    // A doc whose only fence is below MAX_PRERENDER_CHARS: the prerender prefix carries no code, but the
    // caller's full-document scan set docHasCodeFence → hljs must still preload.
    const html = buildWebviewHtml(
      defaults({ preRenderedHtml: '<p>prose only</p>', docHasCodeFence: true }),
    )
    expect(hasHljs(html)).toBe(true)
  })
  it('falls back to the truncated-HTML probe when docHasCodeFence is omitted', () => {
    expect(
      hasHljs(
        buildWebviewHtml(defaults({ preRenderedHtml: '<code>x</code>' })),
      ),
    ).toBe(true)
    expect(
      hasHljs(
        buildWebviewHtml(defaults({ preRenderedHtml: '<p>no code</p>' })),
      ),
    ).toBe(false)
  })
})

describe('sanitizeCss', () => {
  it('strips </style closing-tag sequence case-insensitively', () => {
    expect(sanitizeCss('a</STYLE >b')).toBe('a >b')
    expect(
      sanitizeCss('body{}</style><script>alert(1)</script>'),
    ).not.toContain('</style')
  })

  it('returns empty string for undefined', () => {
    expect(sanitizeCss(undefined)).toBe('')
  })

  it('returns empty string for empty input', () => {
    expect(sanitizeCss('')).toBe('')
  })
})

// Task 38: inline init payload — the webview boots Vditor from this instead of the ready→init roundtrip.
describe('serializeInitPayload', () => {
  it('round-trips through JSON.parse', () => {
    const payload = {
      type: 'init',
      content: '# Hi\n\nsome *text*',
      theme: 'dark',
    }
    expect(JSON.parse(serializeInitPayload(payload))).toEqual(payload)
  })

  it('escapes < so document content cannot break out of the <script> element', () => {
    const evil = 'before </script><script>alert(1)</script> after'
    const out = serializeInitPayload({ content: evil })
    // no raw `</script>` survives in the serialized string (the HTML-injection vector)
    expect(out).not.toContain('</script>')
    expect(out).toContain('\\u003c')
    // …but it still parses back to the exact original content
    expect(JSON.parse(out).content).toBe(evil)
  })
})

describe('buildWebviewHtml inline init payload', () => {
  it('emits a #vmark-init JSON data island when initPayload is provided', () => {
    const json = serializeInitPayload({ type: 'init', content: '# A' })
    const html = buildWebviewHtml(defaults({ initPayload: json }))
    expect(html).toContain('id="vmark-init"')
    expect(html).toContain('type="application/json"')
    expect(html).toContain(`nonce="${NONCE}"`)
    // the data island must come BEFORE the bundle script so main.js can read it on load
    expect(html.indexOf('id="vmark-init"')).toBeLessThan(
      html.indexOf('main.js'),
    )
  })

  it('omits #vmark-init when no payload (roundtrip-only docs)', () => {
    expect(buildWebviewHtml(defaults())).not.toContain('id="vmark-init"')
  })

  it('does not let payload content break out of the script element', () => {
    const json = serializeInitPayload({ content: '</script><b>x</b>' })
    const html = buildWebviewHtml(defaults({ initPayload: json }))
    // exactly one real </script> belongs to the vmark-init block? at minimum the payload's
    // </script> must be escaped — assert the raw sequence from the content is gone.
    expect(html).not.toContain('</script><b>x</b>')
  })
})

describe('CSP pins (185/3i)', () => {
  it("script-src keeps 'unsafe-eval' — wavedrom/vega genuinely eval (empirically verified)", () => {
    // 'wasm-unsafe-eval' was TRIED and reverted: wavedrom eval()s its relaxed-JSON source and
    // vega-embed compiles expressions via eval/new Function — the real-VS-Code renderer suite
    // failed under the narrowed policy. This pin documents the requirement; drop 'unsafe-eval'
    // only together with strict-parse engine upgrades AND a green custom-diagrams-render run.
    const csp = cspContent(buildWebviewHtml(defaults()))
    expect(csp).toMatch(/script-src [^;]*'unsafe-eval'/)
  })

  it('worker-src carries no blob: — no engine spawns blob workers anymore', () => {
    const csp = cspContent(buildWebviewHtml(defaults()))
    const worker = /worker-src ([^;]*);/.exec(csp)?.[1] ?? ''
    expect(worker).toContain(CSP_SRC)
    expect(worker).not.toContain('blob:')
  })
})

// Task 431 — the hljs stylesheet now ships in the initial HTML instead of appearing only when Vditor's
// setCodeTheme runs inside after(). The href has to be byte-identical to what setCodeTheme builds
// (`${cdn}/dist/js/highlight.js/styles/${style}.min.css`), because it compares the raw href attribute and
// removes + re-adds the link on a mismatch — which would recreate the very flash this closes.
describe('hljs stylesheet link (task 431)', () => {
  const linkTag = (html: string) =>
    /<link id="vditorHljsStyle"[^>]*>/.exec(html)?.[0] ?? ''
  const hrefOf = (html: string) =>
    /href="([^"]*)"/.exec(linkTag(html))?.[1] ?? ''

  it('is emitted in the initial HTML with exactly the URL setCodeTheme would build', () => {
    const html = buildWebviewHtml(defaults())
    // Mirrors vditor/src/ts/ui/setCodeTheme.ts:8 verbatim, with our toUri stub as the cdn.
    expect(hrefOf(html)).toBe(
      'https://ext/media/vditor/dist/js/highlight.js/styles/github.min.css',
    )
  })

  it('carries NO cache-bust suffix — setCodeTheme compares the raw attribute', () => {
    expect(hrefOf(buildWebviewHtml(defaults()))).not.toContain('?')
  })

  it('follows the resolved style, not a hardcoded default', () => {
    const html = buildWebviewHtml(
      defaults({
        config: { ...defaults().config, codeStyle: 'atom-one-dark' },
      }),
    )
    expect(hrefOf(html)).toContain('/styles/atom-one-dark.min.css')
  })

  it('is emitted even for a document with no code fence at all', () => {
    // Deliberately ungated: hasCodeFence does not match YAML frontmatter, and a frontmatter-only file
    // is exactly the case task 427 reports. Cheaper to always ship one small local stylesheet.
    const html = buildWebviewHtml(defaults({ docHasCodeFence: false }))
    expect(linkTag(html)).not.toBe('')
  })

  it('precedes the user CSS, which must stay last in the cascade', () => {
    const html = buildWebviewHtml(defaults())
    expect(html.indexOf('id="vditorHljsStyle"')).toBeLessThan(
      html.indexOf('id="custom-css"'),
    )
  })
})

// Task 649: first-paint body state for section indentation (off equals today, on carries step).
describe('section indentation body state (task 649)', () => {
  function bodyTag(html: string): string {
    return /<body [^>]*>/.exec(html)?.[0] ?? ''
  }
  function withIndent(sectionIndent: boolean, sectionIndentSize: number) {
    const base = defaults()
    return defaults({
      config: { ...base.config, sectionIndent, sectionIndentSize },
    })
  }

  it('off: data-section-indent="0" and the default step variable', () => {
    const body = bodyTag(buildWebviewHtml(withIndent(false, 24)))
    expect(body).toContain('data-section-indent="0"')
    expect(body).toContain('--vmde-section-indent-step:24px')
  })

  it('on: data-section-indent="1" and the configured step in px', () => {
    const body = bodyTag(buildWebviewHtml(withIndent(true, 32)))
    expect(body).toContain('data-section-indent="1"')
    expect(body).toContain('--vmde-section-indent-step:32px')
  })

  it('invalid or out-of-range size falls back to 24px', () => {
    for (const bad of [
      Number.NaN,
      3,
      65,
      Number.POSITIVE_INFINITY,
      '9' as never,
    ]) {
      const body = bodyTag(buildWebviewHtml(withIndent(true, bad)))
      expect(body).toContain('--vmde-section-indent-step:24px')
    }
  })

  describe('overlay marks', () => {
    const overlay = (sectionIndent: boolean, savedMode: 'ir' | 'sv' = 'ir') => {
      const base = defaults()
      return buildWebviewHtml(
        defaults({
          preRenderedHtml: '<h2 data-block="0">x</h2>',
          savedMode,
          config: { ...base.config, sectionIndent },
        }),
      )
    }
    it('on: an inline script marks the overlay with the depth rule', () => {
      expect(overlay(true)).toContain('data-vmde-indent-root')
    })
    it('off, or a saved Split mode: no marking script', () => {
      expect(overlay(false)).not.toContain('data-vmde-indent-root')
      expect(overlay(true, 'sv')).not.toContain('data-vmde-indent-root')
    })
  })
})
