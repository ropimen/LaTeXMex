// Japanese, Chinese, and fonts that are not here. Loaded by compiler-worker.js.
// Everything happens in memory, never in the paper's folder.

// Classes for pLaTeX, which latexMex doesn't have, and the same ones for LuaLaTeX.
const JAPANESE_CLASSES = Object.fromEntries(['article', 'report', 'book'].flatMap(kind =>
  [['js' + kind, 'ltjs' + kind], ['j' + kind, 'ltj' + kind], ['uj' + kind, 'ltj' + kind]]));

// Names of fonts -> the most similar one here. "file" is for places that take a single font.
const family = (upright, bold = upright, italic = upright, boldItalic = bold) => ({ file: upright, bold, italic, boldItalic });
const HERE = {
  FandolSong: family('FandolSong-Regular.otf', 'FandolSong-Bold.otf', 'FandolKai-Regular.otf'),
  FandolHei: family('FandolHei-Regular.otf', 'FandolHei-Bold.otf'),
  FandolKai: family('FandolKai-Regular.otf'),
  FandolFang: family('FandolFang-Regular.otf'),
  HaranoAjiMincho: family('HaranoAjiMincho-Regular.otf', 'HaranoAjiMincho-Bold.otf'),
  HaranoAjiGothic: family('HaranoAjiGothic-Regular.otf', 'HaranoAjiGothic-Bold.otf'),
  TeXGyreTermes: family(...['regular', 'bold', 'italic', 'bolditalic'].map(style => `texgyretermes-${style}.otf`)),
  TeXGyreHeros: family(...['regular', 'bold', 'italic', 'bolditalic'].map(style => `texgyreheros-${style}.otf`)),
  TeXGyreCursor: family(...['regular', 'bold', 'italic', 'bolditalic'].map(style => `texgyrecursor-${style}.otf`)),
  // These also have Cyrillic and Greek letters.
  LinuxLibertine: family('LinLibertine_R.otf', 'LinLibertine_RB.otf', 'LinLibertine_RI.otf', 'LinLibertine_RBI.otf'),
  LinuxBiolinum: family('LinBiolinum_R.otf', 'LinBiolinum_RB.otf', 'LinBiolinum_RI.otf', 'LinBiolinum_RBO.otf'),
};
const SIMILAR = [
  [/^(N?SimSun|宋体|新宋体|STSong|华文宋体|Songti SC|Noto Serif (CJK )?SC|Source Han Serif( SC| CN)?|思源宋体.*)$/i, 'FandolSong'],
  [/^(SimHei|黑体|Microsoft YaHei( UI)?|微软雅黑|msyh|DengXian|等线|STHeiti|STXihei|华文黑体|华文细黑|Heiti SC|PingFang SC|Noto Sans (CJK )?SC|Source Han Sans( SC| CN)?|思源黑体.*|WenQuanYi .*)$/i, 'FandolHei'],
  [/^(KaiTi(_GB2312)?|楷体(_GB2312)?|simkai|STKaiti|华文楷体|Kaiti SC|LXGW WenKai.*)$/i, 'FandolKai'],
  [/^(FangSong(_GB2312)?|仿宋(_GB2312)?|simfang|STFangsong|华文仿宋)$/i, 'FandolFang'],
  [/^(MS P?Mincho|ＭＳ Ｐ?明朝|msmincho|Yu ?Mincho.*|游明朝.*|Hiragino Mincho.*|ヒラギノ明朝.*|IPA(ex|P)?(Mincho|明朝)|TakaoP?Mincho|Noto Serif (CJK )?JP|Source Han Serif JP|源ノ明朝.*|P?MingLiU|新細明體|細明體|Noto Serif (CJK )?TC)$/i, 'HaranoAjiMincho'],
  [/^(MS (P|UI )?Gothic|ＭＳ Ｐ?ゴシック|msgothic|Yu ?Gothic.*|游ゴシック.*|Meiryo.*|メイリオ|Hiragino (Kaku|Sans).*|ヒラギノ角ゴ.*|IPA(ex|P)?(Gothic|ゴシック)|TakaoP?Gothic|Noto Sans (CJK )?JP|Source Han Sans JP|源ノ角ゴシック.*|Microsoft JhengHei|微軟正黑體|Noto Sans (CJK )?TC)$/i, 'HaranoAjiGothic'],
  [/^(Times New Roman|Times|Liberation Serif|Cambria|Georgia)$/i, 'TeXGyreTermes', 'LinuxLibertine'],
  [/^(Arial|Helvetica( Neue)?|Liberation Sans|Calibri|Segoe UI|Verdana|Tahoma)$/i, 'TeXGyreHeros', 'LinuxBiolinum'],
  [/^(Courier New|Courier|Liberation Mono|Consolas|Menlo|Monaco)$/i, 'TeXGyreCursor', 'LinuxBiolinum'],
];
// The fonts of cjk.tar by their own names
const OWN_NAME = /^(Fandol(?:Song|Hei|Kai|Fang)|HaranoAji(?:Mincho|Gothic))(?:-(\w+))?$/;
// \setmainfont[...]{Name}, \setCJKfamilyfont{x}[...]{Name}, \newfontfamily\x[...]{Name}...
const FONT_COMMAND = /(\\(?:fontspec|(?:set|new|renew)\w*(?:font|fontfamily|fontface))(?![A-Za-z])\*?\s*(?:\[[^\]]*\]\s*)?(?:\\\w+\s*|\{[^{}]*\}\s*)?(?:\[[^\]]*\]\s*)?\{\s*)([^{}\\]+?)(?=\s*\})/g;
const FONT_FEATURE = /((?:Upright|Bold|Italic|Slanted|BoldItalic|BoldSlanted|SmallCaps)Font\s*=\s*\{?\s*)([^,{}[\]\\]+?)(?=\s*[,}\]])/g;

const SOURCE = /\.(tex|ltx|sty|cls|def|cfg)$/i;

class Languages {
  cjk = false;      // needs the fonts of cjk.tar
  engine = null;    // 'xe', 'lua', or null for the usual choice
  files = [];       // stand-ins: [name, bytes]
  problems = [];
  wanted = [];      // names of fonts to look for on this PC
  #local = new Map();    // name of a font -> its files from this PC, or why there are none
  #prepared = new Map(); // path -> bytes with other font names
  #unknown = new Set();  // names of fonts that LaTeX didn't find

  clear() { this.#unknown.clear(); }

  forgetLocal() { this.#local.clear(); }

  // The page's answer: the fonts it found on this PC
  addLocal(names, found, access) {
    for (const name of names) this.#local.set(name, access);
    for (const { name, faces: { regular, bold, italic, boldItalic } } of found) {
      const key = 'PC' + regular.name.replace(/\W/g, '');
      HERE[key] = family(regular.file, bold?.file, italic?.file, (boldItalic ?? bold ?? italic)?.file);
      this.#local.set(name, { key });
    }
  }

  // Read the log of a compile. True if it names more fonts that are not here, so that compiling again helps.
  learn(log) {
    const before = this.#unknown.size;
    for (const [, name] of log.replace(/\r?\n\(fontspec\) */g, ' ').matchAll(/The font "([^"]+)" cannot be found/g)) this.#unknown.add(name);
    return this.#unknown.size > before;
  }

  // Look at the current paper.
  update(files, main) {
    this.files = [];
    this.problems = [];
    this.wanted = [];
    this.#prepared.clear();
    const texts = new Map();
    for (const [path, bytes] of files) if (SOURCE.test(path)) texts.set(path, new TextDecoder().decode(bytes));
    const all = [...texts.values()].join('\n').replace(/(?<!\\)%.*/g, '');
    const [, options = '', name = ''] = (texts.get(main) ?? '').match(/^[^%\n]*\\documentclass\s*(?:\[([^\]]*)\])?\s*\{\s*([^}\s]+)\s*\}/m) ?? [];
    const uses = names => new RegExp(`\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*(?<![\\w-])(?:${names})(?![\\w-])`).test(all);

    const japanese = Object.hasOwn(JAPANESE_CLASSES, name) && !files.has(name + '.cls');
    const bxjs = /^bxjs/.test(name);
    this.engine = japanese || /^(ltj|jlreq)/.test(name) || uses('luatexja[\\w-]*') || (bxjs && !/xelatex/.test(options)) ? 'lua'
      : bxjs || /^ctex/.test(name) || uses('xeCJK|ctex|zxjatype|CJKutf8|CJK') ? 'xe' : null;
    const kana = /[\u3040-\u30ff]/.test(all);
    this.cjk = Boolean(this.engine) || /Fandol|Harano ?Aji/.test(all);

    const add = (file, text) => this.files.push([file, new TextEncoder().encode(text)]);
    if (japanese) {
      const other = JAPANESE_CLASSES[name];
      add(name + '.cls', `\\ProvidesClass{${name}}[2026/12/28 LaTeXMex: ${other} instead]\\DeclareOption*{\\PassOptionsToClass{\\CurrentOption}{${other}}}\\ProcessOptions\\relax\\LoadClass{${other}}\n`);
      add('otf.sty', '\\ProvidesPackage{otf}[2026/12/28 LaTeXMex: luatexja-otf instead]\\DeclareOption*{}\\ProcessOptions\\relax\\RequirePackage{luatexja-otf}\n');
      for (const only of ['plautopatch', 'pxjahyper']) add(only + '.sty', `\\ProvidesPackage{${only}}[2026/12/28 LaTeXMex: only for pLaTeX]\\DeclareOption*{}\\ProcessOptions\\relax\n`);
      this.problems.push({ severity: 'warning', file: main, message: `The class ${name} is for pLaTeX, which is not included. Shown with ${other} and LuaLaTeX; line and page breaks can differ.` });
    }
    if (this.engine === 'xe') {
      const [serif, sans, mono] = kana ? ['HaranoAjiMincho', 'HaranoAjiGothic', 'HaranoAjiGothic'] : ['FandolSong', 'FandolHei', 'FandolFang'];
      const set = (command, { file, bold, italic }) => `\\xeCJK_set_family:enn{${command}}{BoldFont=${bold},ItalicFont=${italic}}{${file}}`;
      // The packages' own settings files. Their default font, Yinshui, is not included.
      add('xeCJK.cfg', '\\ProvidesExplFile{xeCJK.cfg}{2026-12-28}{1}{LaTeXMex: default fonts}\n\\cs_set_protected:Npn\\__xeCJK_load_yinshui:{'
        + set('\\CJKrmdefault', HERE[serif]) + set('\\CJKsfdefault', HERE[sans]) + set('\\CJKttdefault', HERE[mono]) + '}\n');
      add('ctexopts.cfg', '\\ProvidesExplFile{ctexopts.cfg}{2026-12-28}{1}{LaTeXMex: default fonts}\n\\keys_set:nn{ctex/option}{fontset=fandol}\n');
      if (uses('CJKutf8|CJK')) {
        const environment = '\\newenvironment{CJK}[3][]{}{}\\newenvironment{CJK*}[3][]{}{}\n';
        const names = [['gbsn', 'FandolSong'], ['gkai', 'FandolKai'], ['bsmi', 'HaranoAjiMincho'], ['bkai', 'HaranoAjiMincho'], ['min', 'HaranoAjiMincho'], ['goth', 'HaranoAjiGothic']]
          .map(([old, font]) => `\\setCJKfamilyfont{${old}}{${HERE[font].file}}`).join('');
        add('latexmexcjk.sty', `\\ProvidesPackage{latexmexcjk}[2026/12/28 LaTeXMex: xeCJK instead of CJK]\\DeclareOption*{}\\ProcessOptions\\relax\\RequirePackage{xeCJK}\n${environment}${names}\n`);
      }
    }

    const ownFonts = new Map([...files.keys()].filter(path => /\.(ttf|otf|ttc)$/i.test(path))
      .map(path => [path.split('/').pop().replace(/\.\w+$/, '').toLowerCase(), path.slice(main.lastIndexOf('/') + 1)]));
    const wide = /[\u0370-\u04ff]/.test(all);
    const shown = new Map(); // font of the paper -> font shown
    const used = new Set();  // families that need a file with their bold and italic
    for (const [path, text] of texts) {
      const similar = (font, single, offset, command = '') => {
        const bare = font.replace(/\.(ttf|otf|ttc)$/i, '');
        const file = ownFonts.get(bare.toLowerCase());
        if (file) return this.#unknown.has(font) ? file : null; // LaTeX only finds it by its file name
        const [, own, weight = 'Regular'] = bare.replaceAll(' ', '').match(OWN_NAME) ?? [];
        if (own && weight !== 'Regular') return `${own}-${weight}.otf`;
        if (own && !single) used.add(own);
        if (own) return single ? HERE[own].file : 'latexmex' + own;
        const found = SIMILAR.find(([names]) => names.test(bare)) ?? (this.#unknown.has(font) ? this.#guess(command + font, kana) : null);
        if (!found) return null;
        const local = this.#local.get(font);
        if (local?.key) {
          if (!single) used.add(local.key);
          return single ? HERE[local.key].file : 'latexmex' + local.key;
        }
        if (!local && !this.wanted.includes(font)) this.wanted.push(font);
        const here = wide && found[2] ? found[2] : found[1];
        if (!shown.has(font)) {
          shown.set(font, here);
          used.add(here);
          this.problems.push({ severity: 'warning', file: path, line: text.slice(0, offset).split('\n').length, message: `Font "${font}" is not ${local === 'granted' ? 'on this computer' : 'available here'}. ${here} is shown instead.`,
            canAsk: local === 'prompt' });
        }
        return single ? HERE[here].file : 'latexmex' + here;
      };
      const comment = offset => /(?<!\\)%/.test(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset));
      const swap = single => (whole, before, font, offset) => {
        const other = comment(offset) ? null : similar(font, single, offset + before.length, before);
        return other ? before + other : whole;
      };
      let changed = text.replace(FONT_FEATURE, swap(true)).replace(FONT_COMMAND, swap(false));
      if (this.engine === 'xe') changed = changed.replace(/(\bfontset\s*=\s*)(?:windows\w*|mac\w*|adobe|founder|hanyi|ubuntu|yinshui)\b/g, '$1fandol');
      if (this.engine === 'xe') { // xeCJK refuses to work next to the packages it replaces
        changed = changed.replace(/(\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{)([^}]*)(?=\})/g, (whole, start, list) =>
          start + list.replace(/(?<![\w-])CJK(?:utf8|punct)?(?![\w-])/g, 'latexmexcjk'));
      }
      if (japanese || bxjs || name === 'jlreq') {
        // Options that only make sense with pLaTeX
        changed = changed.replace(/(\\(?:documentclass|usepackage)\s*\[)([^\]]*)(?=\])/g, (whole, start, list) =>
          start + list.replace(/(^|,)(\s*)(?:dvipdfmx?|dvips|u?platex|autodetect-engine)(?=\s*(?:,|$))/g, '$1$2').replace(/^,/, ''));
      }
      if (bxjs && path === main && this.engine === 'lua' && !/lualatex/.test(options)) {
        changed = changed.replace(/(\\documentclass\s*)(?:\[([^\]]*)\])?/, (whole, start, list) => `${start}[lualatex${list ? ',' + list : ''}]`);
      }
      if (changed !== text) this.#prepared.set(path, new TextEncoder().encode(changed));
    }
    for (const here of used) {
      const { file, bold, italic, boldItalic } = HERE[here];
      add(`latexmex${here}.fontspec`, `\\defaultfontfeatures[latexmex${here}]{UprightFont=${file},BoldFont=${bold},ItalicFont=${italic},BoldItalicFont=${boldItalic}}\n`);
      if (/^(Fandol|Harano)/.test(here)) this.cjk = true;
    }
  }

  // For a font nobody here has heard of, going by the command and the name
  #guess(text, kana) {
    const sans = /sans|gothic|hei|kaku/i.test(text), mono = /mono|code|tt\w*font|courier/i.test(text);
    if (/CJK|jfont|jfamily/.test(text)) return [null, (kana ? ['HaranoAjiMincho', 'HaranoAjiGothic'] : ['FandolSong', 'FandolHei'])[Number(sans || mono)]];
    return mono ? [null, 'TeXGyreCursor', 'LinuxBiolinum'] : sans ? [null, 'TeXGyreHeros', 'LinuxBiolinum'] : [null, 'TeXGyreTermes', 'LinuxLibertine'];
  }

  // A source file of the paper as LaTeX should get it
  prepare(path, bytes) { return this.#prepared.get(path) ?? bytes; }
}
