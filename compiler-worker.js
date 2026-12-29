// Runs BusyTeX. The engine is loaded once and kept for all compiles.
// The paper's files live in this worker's memory: the page sends only what changed.

// Without this, the bundle loader stores a second copy of the 342 MB bundle in the Chrome profile.
Object.defineProperty(self, 'indexedDB', { value: undefined });

importScripts('engine/busytex_biber.js', 'engine/busytex_pipeline.js', 'repair.js', 'languages.js');

const engineUrl = name => new URL('engine/' + name, self.location.href).href;
const BUNDLE = engineUrl('texlive-extra.js');
const FONTS = '/latexmex-fonts'; // where the files of fonts.tar and cjk.tar go in the engine's memory
const MAX_PASSES = 5;
const MAX_REPAIRS = 15;

// The engine files stay unmodified: our changes are in this subclass.
class Pipeline extends BusytexPipeline {
  constructor(onReady) {
    super(engineUrl('busytex.js'), engineUrl('busytex.wasm'), [BUNDLE], [BUNDLE], [],
      () => {}, onReady, true, BusytexPipeline.ScriptLoaderWorker,
      engineUrl('biber.js'), engineUrl('biber.wasm'), engineUrl('biber.data')); // loaded at the first use
    this.print = () => {};               // the default prints everything to the console
    this.env.max_print_line = '1000';    // don't cut long log lines at 79 characters
    this.env.TEXMFHOME = FONTS;          // LaTeX also looks for its files there
    this.env.TEXFONTMAPS = FONTS + '/fonts/map//:'; // the ":" keeps the normal places too
  }

  _run_cmd(Module, FS, cmd, ...rest) {
    if (!/latex$/.test(cmd[0])) {
      if (cmd[0] !== 'bibtex8') return super._run_cmd(Module, FS, cmd, ...rest);
      // Packages such as multibib and bibunits keep an .aux file for each further bibliography.
      const main = cmd.at(-1);
      if (!FS.analyzePath(main).exists) return super._run_cmd(Module, FS, cmd, ...rest);
      const own = aux => /^\\bibdata\b/m.test(FS.readFile(aux, { encoding: 'utf8' }));
      const mainText = FS.readFile(main, { encoding: 'utf8' });
      const others = FS.readdir('.').filter(name => name.endsWith('.aux') && name !== main && own(name));
      const separate = others.filter(name => !mainText.includes(`\\@input{${name}}`) || /^bu\d*\.aux$/.test(name));
      let done = { exit_code: 0, log: '' };
      if (!separate.length || own(main)) done = super._run_cmd(Module, FS, cmd, ...rest);
      for (const name of separate) {
        const paths = [...rest]; // error_messages, verbose, log, blg, aux, bbl, mem_header, logs
        paths[3] = name.replace(/aux$/, 'blg');
        paths[5] = name.replace(/aux$/, 'bbl');
        super._run_cmd(Module, FS, [...cmd.slice(0, -1), name], ...paths);
      }
      return { ...done, exit_code: 0 }; // a faulty .bib must not stop the paper
    }
    // Go on after errors, and report them as "file:line: message".
    const args = cmd.filter(arg => arg !== '--halt-on-error' && !arg.startsWith('--interaction'));
    args.splice(1, 0, '-file-line-error', '--interaction=nonstopmode');
    const done = super._run_cmd(Module, FS, args, ...rest);
    this.#sortLists(Module, FS, rest);
    return { ...done, exit_code: 0 }; // build() checks for the PDF itself
  }

  // Glossaries, acronyms, symbol lists and extra indexes are printed only after MakeIndex has sorted
  // them. The engine itself does this for the main index.
  #sortLists(Module, FS, rest) {
    this.unsorted = []; // problems for the list above the PDF
    const aux = rest[4];
    if (!FS.analyzePath(aux).exists) return;
    const main = aux.replace(/\.aux$/, '');
    const text = FS.readFile(aux, { encoding: 'utf8' });
    const jobs = new Map(); // unsorted file -> [sorted file, options]
    if (FS.analyzePath(main + '.nlo').exists) jobs.set(main + '.nlo', [main + '.nls', ['-s', 'nomencl.ist']]);
    for (const name of FS.readdir('.')) {
      if (name.endsWith('.idx') && name !== main + '.idx') jobs.set(name, [name.replace(/idx$/, 'ind'), []]);
    }
    const style = text.match(/^\\@istfilename\{(.+\.ist)\}/m)?.[1];
    const letters = /^\\@glsorder\{letter\}/m.test(text) ? ['-l'] : [];
    for (const [, sorted, unsorted] of text.matchAll(/^\\@newglossary\{[^}]*\}\{[^}]*\}\{([^}]*)\}\{([^}]*)\}/gm)) {
      if (style) jobs.set(`${main}.${unsorted}`, [`${main}.${sorted}`, ['-s', style, ...letters]]);
    }
    const program = /^\\@istfilename\{.+\.xdy\}/m.test(text) ? 'xindy' : /^\\glsxtr@resource/m.test(text) ? 'bib2gls' : null;
    if (program) {
      this.unsorted.push({ severity: 'warning', message: `The glossary needs the program ${program}, which can't run here, so it is not shown.` });
    }
    for (const [unsorted, [sorted, options]] of jobs) {
      if (!FS.analyzePath(unsorted).exists) continue;
      if (!FS.stat(unsorted).size) { this.remove(FS, sorted); continue; } // the list became empty
      const report = unsorted + '.ilg';
      const others = [...rest]; // error_messages, verbose, log, blg, aux, bbl, mem_header, logs
      others[2] = report;
      others[7] = [];
      super._run_cmd(Module, FS, ['makeindex', ...options, '-t', report, '-o', sorted, unsorted], ...others);
    }
  }

  async _run_biber(FS, main, ...rest) {
    // Biber gets all .bib files in one folder, so leave the folders out of its control file.
    const control = main.replace('.tex', '.bcf');
    if (FS.analyzePath(control).exists) {
      const text = FS.readFile(control, { encoding: 'utf8' });
      FS.writeFile(control, text.replace(/(<bcf:datasource[^>]*>)[^<]*\/([^<\/]*<)/g, '$1$2'));
    }
    await super._run_biber(FS, main, ...rest);
    return 0; // a faulty .bib must not stop the paper
  }
}

const pipeline = new Pipeline(() => postMessage({ type: 'ready' }));
pipeline.Module.catch(error => postMessage({ type: 'fatal', message: String(error) }));

const decoder = new TextDecoder();

// Fonts and packages that the bundle lacks. They stay in the engine's memory, apart from the paper's files.
// "texmf-var/" in cjk.tar holds what LuaLaTeX works out about each Japanese font: 10 s and much memory per
// font otherwise. It only trusts that if the font has the same date as then, so all files get this one.
const FILE_DATE = Date.UTC(2026, 0, 1);
let fontMap = null; // the engine's list of fonts, plus ours
async function unpack(archive) {
  const { FS, PATH } = await pipeline.Module;
  const tar = new Uint8Array(await (await fetch(engineUrl(archive))).arrayBuffer());
  const field = (start, length) => decoder.decode(tar.subarray(start, start + length)).replace(/\0[^]*/, '');
  fontMap ??= FS.readFile(pipeline.dir_texmfvar + '/fonts/map/pdftex/updmap/pdftex.map', { encoding: 'utf8' });
  for (let at = 0; tar[at];) { // for each file a block of 512 bytes with name and size, then the file
    const path = `${FONTS}/${field(at, 100)}`.replace(`${FONTS}/texmf-var`, pipeline.dir_texmfvar);
    const size = parseInt(field(at + 124, 12), 8);
    const bytes = tar.slice(at + 512, at + 512 + size);
    pipeline.mkdir_p(FS, PATH, PATH.dirname(path));
    FS.writeFile(path, bytes, { canOwn: true }); // no second copy
    FS.utime(path, FILE_DATE, FILE_DATE);
    if (path.endsWith('.map')) fontMap += '\n' + decoder.decode(bytes);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  FS.writeFile(FONTS + '/fonts/map/pdftex.map', fontMap);
}
const fonts = unpack('fonts.tar');
fonts.catch(error => postMessage({ type: 'fatal', message: 'fonts.tar: ' + error }));
let extras = [];          // [path, bytes] of the files in tex/
let files = new Map();    // the paper: path -> bytes
let saved = null;         // files LaTeX generated last time (.aux, .toc, .bbl...): path -> bytes
let savedCitations = '';
let savedFor = '';        // main file and engine of the saved files
let bibliographyChanged = true;
let bibliographyLog = '';

const repair = new Repair();
const languages = new Languages();
let cjkFonts = null; // Japanese and Chinese: 75 MB, so only when a paper needs them

// The paper names fonts that are not included: maybe this PC has them. Only the page can look.
let gotFonts;
let fontsForLua = false;
async function addLocalFonts(main) {
  const lua = driverFor(main).startsWith('lua');
  if (lua !== fontsForLua) { // it gets some fonts in another form
    fontsForLua = lua;
    languages.forgetLocal();
    languages.update(files, main);
  }
  const names = languages.wanted;
  if (!names.length) return;
  const { access, found } = await new Promise(resolve => { gotFonts = resolve; postMessage({ type: 'fonts', names, lua }); });
  const { FS, PATH } = await pipeline.Module;
  for (const { faces } of found) {
    for (const face of Object.values(faces)) {
      const type = face.bytes[0] === 0x4f ? 'otf' : 'ttf'; // "OTTO"
      face.file = `pc-${face.name.replace(/[^\w-]/g, '')}.${type}`;
      const path = `${FONTS}/fonts/truetype/pc/${face.file}`;
      pipeline.mkdir_p(FS, PATH, PATH.dirname(path));
      FS.writeFile(path, face.bytes, { canOwn: true });
    }
  }
  languages.addLocal(names, found, access);
  languages.update(files, main);
}

const folderOf = path => path.slice(0, path.lastIndexOf('/') + 1);

// The paper's files plus those of tex/ that the paper doesn't have itself.
function inputsFor(main) {
  const inputs = new Map();
  for (const [path, bytes] of files) inputs.set(path, languages.prepare(path, bytes));
  for (const [name, bytes] of [...languages.files, ...extras]) {
    const path = folderOf(main) + name;
    if (!inputs.has(path)) inputs.set(path, bytes);
  }
  for (const [path, bytes] of repair.files) if (!inputs.has(path)) inputs.set(path, bytes);
  if (inputs.has(main)) inputs.set(main, repair.prepareMain(inputs.get(main)));
  return inputs;
}

// pdfLaTeX, unless the paper asks for another engine or uses something that needs one.
function driverFor(main) {
  const engines = { pdf: 'pdftex_bibtex8', xe: 'xetex_bibtex8_dvipdfmx', lua: 'luahbtex_bibtex8' };
  const asked = decoder.decode(files.get(main)).match(/^%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(pdf|xe|lua)(?:la)?tex/im)?.[1];
  if (asked) return engines[asked.toLowerCase()];
  const uses = names => [...files].some(([path, bytes]) => /\.(tex|sty|cls)$/.test(path)
    && new RegExp(`^[^%\\n]*\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*\\b(?:${names})\\b`, 'm').test(decoder.decode(bytes)));
  if (languages.engine) return engines[languages.engine];
  if (uses('luacode|luatextra')) return engines.lua;
  if (uses('fontspec|unicode-math|polyglossia|mathspec')) return engines.xe;
  return engines.pdf;
}

// Everything LaTeX wrote that is needed again by the next pass.
async function readGenerated(inputs, main) {
  const { FS } = await pipeline.Module;
  const root = pipeline.project_dir;
  const mainPdf = main.replace(/\.[^.]*$/, '.pdf');
  const found = new Map();
  const walk = folder => {
    for (const name of FS.readdir(folder)) {
      if (name === '.' || name === '..') continue;
      const full = folder + '/' + name;
      const path = full.slice(root.length + 1);
      if (FS.isDir(FS.stat(full).mode)) walk(full);
      else if (!inputs.has(path) && path !== mainPdf && !/\.(log|blg|ilg|xdv|synctex\.gz)$/.test(name)) {
        found.set(path, FS.readFile(full));
      }
    }
  };
  walk(root);
  return found;
}

function sameFiles(a, b) {
  if (a.size !== b.size) return false;
  for (const [path, bytes] of a) {
    const other = b.get(path);
    if (!other || other.length !== bytes.length || !bytes.every((byte, i) => byte === other[i])) return false;
  }
  return true;
}

// The lines of the .aux files that BibTeX reads.
function citationsIn(generated) {
  let text = '';
  for (const [path, bytes] of generated) {
    if (path.endsWith('.aux')) {
      text += (decoder.decode(bytes).match(/^\\(citation|bibdata|bibstyle|abx@aux@cite).*$/gm) ?? []).join('\n');
    }
  }
  return text;
}

async function build(main) {
  repair.update(files);
  languages.update(files, main);
  await addLocalFonts(main);
  if (languages.cjk) await (cjkFonts ??= unpack('cjk.tar'));
  const driver = driverFor(main);
  const bbl = main.replace(/\.[^.]*$/, '.bbl');
  const hasBib = [...files.keys()].some(path => path.endsWith('.bib'));
  const useBibtex = hasBib && [...files].some(([path, bytes]) =>
    path.endsWith('.tex') && /^[^%\n]*\\(?:(?:bibliography(?!style|unit)[A-Za-z]*|addbibresource)\s*[[{]|putbib\b)/m.test(decoder.decode(bytes)));

  // biblatex uses Biber unless told otherwise.
  const biblatex = [...files].filter(([path]) => /\.(tex|sty|cls)$/.test(path))
    .map(([, bytes]) => decoder.decode(bytes).match(/^[^%\n]*\\(?:usepackage|RequirePackage)\s*(\[[^\]]*\])?\s*\{biblatex(?:-chicago)?\}/m)).find(Boolean);
  const useBiber = Boolean(biblatex) && !/backend\s*=\s*bibtex/.test(biblatex[1] ?? '');

  let inputs;
  const prepare = () => {
    inputs = inputsFor(main);
    // BibTeX writes its own .bbl. Without a .bib file, one that came with the paper is used.
    if (useBibtex) inputs.delete(bbl);
  };
  prepare();

  let passes = 0;
  const pass = async (seeds, bibtex) => {
    passes++;
    const list = [...inputs, ...(seeds ?? [])].map(([path, contents]) => ({ path, contents }));
    const result = await pipeline.compile(list, main, bibtex, bibtex && useBiber, null, false,
      BusytexPipeline.VerboseSilent, driver, [BUNDLE]);
    if (!result.pdf?.length) result.pdf = null; // sometimes it is empty instead of missing
    return result;
  };

  // Fast: one pass with the files of the last compile. Full: start from nothing.
  let previous = saved && main + driver === savedFor && !(useBibtex && bibliographyChanged) ? saved : null;
  let result = await pass(previous, !previous && useBibtex);
  // Give missing files, fonts and unknown commands a stand-in, and try again.
  for (let i = 0; i < MAX_REPAIRS; i++) {
    const log = logOf(result, false);
    const fonts = languages.learn(log);
    if (!repair.learn(log, folderOf(main), inputs) && !fonts) break;
    if (fonts) {
      languages.update(files, main);
      await addLocalFonts(main);
      if (languages.cjk) await (cjkFonts ??= unpack('cjk.tar'));
    }
    prepare();
    result = await pass(previous, !previous && useBibtex);
  }
  if (!result.pdf && previous) {
    previous = null;
    result = await pass(null, useBibtex);
  }
  if (!previous) bibliographyLog = logOf(result, true);
  if (!result.pdf) return { result, passes };

  let generated = await readGenerated(inputs, main);
  if (previous && useBibtex && citationsIn(generated) !== savedCitations) {
    result = await pass(generated, true);
    bibliographyLog = logOf(result, true);
    if (!result.pdf) return { result, passes };
    previous = null;
    generated = await readGenerated(inputs, main);
  }
  // Repeat while references, contents or citations still move.
  for (let i = 1; i < MAX_PASSES && !(previous && sameFiles(previous, generated)); i++) {
    previous = generated;
    result = await pass(previous, false);
    if (!result.pdf) return { result, passes };
    generated = await readGenerated(inputs, main);
  }

  saved = generated;
  savedFor = main + driver;
  savedCitations = citationsIn(generated);
  bibliographyChanged = false;
  return { result, passes };
}

function logOf(result, bibtex) {
  return result.logs.filter(entry => /^bib(tex|er)/.test(entry.cmd) === bibtex)
    .map(entry => entry.log || entry.stdout || entry.stderr).join('\n');
}

onmessage = async ({ data }) => {
  if (data.type === 'extras') {
    extras = data.files;
    return;
  }
  if (data.type === 'fonts') return gotFonts(data);
  if (data.type === 'forget-fonts') return languages.forgetLocal();
  const { id, main, reset, changes } = data;
  const start = performance.now();
  if (reset) {
    files = new Map();
    saved = null;
    bibliographyChanged = true;
    repair.clear();
    languages.clear();
  }
  for (const { path, contents } of changes) {
    // A new file may be one that was missing.
    if (contents && !files.has(path)) repair.clear();
    if (contents) files.set(path, contents);
    else files.delete(path);
    if (/\.(bib|bst)$/.test(path)) bibliographyChanged = true;
  }
  try {
    await fonts;
    const { result, passes } = await build(main);
    const { pdf } = result;
    const synctex = pdf && result.synctex?.length ? result.synctex : null; // which source line made what
    const texLog = logOf(result, false);
    const problems = repair.problems(texLog, bibliographyLog, [...languages.problems, ...pipeline.unsorted]);
    const log = texLog + (bibliographyLog ? '\n\nBibliography\n' + bibliographyLog : '');
    postMessage({ type: 'result', id, pdf, synctex, root: pipeline.project_dir, log, problems, passes, ms: Math.round(performance.now() - start) },
      [pdf, synctex].filter(Boolean).map(bytes => bytes.buffer));
  } catch (error) {
    postMessage({ type: 'result', id, pdf: null, log: String(error?.stack ?? error), crashed: true });
  }
};
