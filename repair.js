// Lets a paper with faults still give a PDF, and lists the faults.
// Loaded by compiler-worker.js. Everything here happens in memory, never in the paper's folder.
//
// LaTeX itself can go on after most errors, but leaves nothing in the faulty place, and it stops
// at a missing package or file. So those get a stand-in: a placeholder image, a red note, or an
// empty package. Unknown commands print their own name in red.

const decodeText = bytes => new TextDecoder().decode(bytes);
const encodeText = text => new TextEncoder().encode(text);
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const IMAGE = /\.(pdf|png|jpe?g|eps)$/i;
const TEXT = /\.(tex|ltx|tikz|pgf)$/i;

// TeX code that prints in red with any engine, without needing a colour package.
const inRed = text => String.raw`\ifdefined\XeTeXversion\special{color push rgb 0.8 0 0}\else`
  + String.raw`\ifdefined\pdfextension\pdfextension colorstack 0 push{0.8 0 0 rg 0.8 0 0 RG}\else`
  + String.raw`\pdfcolorstack 0 push{0.8 0 0 rg 0.8 0 0 RG}\fi\fi ${text}`
  + String.raw`\ifdefined\XeTeXversion\special{color pop}\else`
  + String.raw`\ifdefined\pdfextension\pdfextension colorstack 0 pop\else\pdfcolorstack 0 pop\fi\fi `;

// A one-page PDF: a dashed box with the name of the missing image.
function placeholderImage(title, name) {
  const width = 360, height = 200;
  const clean = text => text.replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');
  const line = (text, y, size) => {
    const fitted = Math.min(size, (width - 30) / (text.length * 0.56));
    const x = (width - text.length * fitted * 0.5) / 2;
    return `BT /F ${fitted.toFixed(2)} Tf ${x.toFixed(1)} ${y} Td (${clean(text)}) Tj ET\n`;
  };
  const drawing = `1 0.95 0.94 rg 0.8 0 0 RG 1.5 w [6 4] 0 d 3 3 ${width - 6} ${height - 6} re B\n0.7 0 0 rg\n`
    + line(title, 108, 17) + line(name, 82, 13);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>`,
    `<< /Length ${drawing.length} >>\nstream\n${drawing}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const table = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    + `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return encodeText(pdf);
}

class Repair {
  #files = new Map();     // path -> { name, message, bytes, located }
  #commands = new Set();  // names of unknown commands
  #sources = [];          // [path, lines without comments]

  clear() {
    this.#files.clear();
    this.#commands.clear();
  }

  // Look at the current paper, and drop stand-ins it no longer needs.
  update(files) {
    this.#sources = [...files].filter(([path]) => /\.(tex|ltx|sty|cls)$/i.test(path))
      .map(([path, bytes]) => [path, decodeText(bytes).split('\n').map(line => line.replace(/(?<!\\)%.*/, ''))]);
    for (const [path, file] of this.#files) {
      if (file.located && !this.#find(file.name)) this.#files.delete(path);
    }
    for (const name of this.#commands) if (!this.#isUnknown(name)) this.#commands.delete(name);
  }

  // Where the paper names a file: { file, line }
  #find(name) {
    const bare = escapeRegExp(name.replace(/\.\w+$/, ''));
    return this.#search(new RegExp(`(^|[\\s{,/])${bare}(\\.\\w+)?(?=[\\s},]|$)`));
  }

  #search(pattern) {
    for (const [file, lines] of this.#sources) {
      const index = lines.findIndex(line => pattern.test(line));
      if (index >= 0) return { file, line: index + 1 };
    }
    return null;
  }

  // Used in the paper, and not defined there.
  #isUnknown(name) {
    const command = `\\\\${name}(?![A-Za-z@])`;
    const defined = `\\\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|\\w+DocumentCommand|[gex]?def|let)\\*?\\s*\\{?\\s*${command}`;
    return this.#search(new RegExp(command)) && !this.#search(new RegExp(defined));
  }

  // Read the log of a compile. True if there are new stand-ins, so that compiling again helps.
  learn(log, folder, taken) {
    let found = false;
    for (const [, name] of log.matchAll(/(?:LaTeX|Package pdftex\.def) Error: File [`'](.+?)' not found/g)) {
      const file = this.#standIn(name);
      if (!file) continue;
      const path = this.#inside(folder + file.as);
      if (!path || taken.has(path) || this.#files.has(path)) continue;
      this.#files.set(path, { ...file, name, located: Boolean(this.#find(name)) });
      found = true;
    }
    for (const name of undefinedCommands(log)) {
      if (this.#commands.has(name) || !this.#isUnknown(name)) continue;
      this.#commands.add(name);
      found = true;
    }
    return found;
  }

  #standIn(name) {
    if (/\.sty$/i.test(name)) {
      return {
        as: name, message: `Package "${name.slice(0, -4)}" is not included in LaTeXMex. Its commands have no effect.`,
        bytes: encodeText(`\\ProvidesPackage{${name.slice(0, -4)}}\\DeclareOption*{}\\ProcessOptions\\relax\n`),
      };
    }
    if (TEXT.test(name)) {
      const note = inRed(`\\texttt{[missing file: \\detokenize{${name}}]}`);
      return {
        as: name, message: `File "${name}" not found.`,
        // Print only after \begin{document}
        bytes: encodeText(`\\expandafter\\ifx\\csname @nodocument\\endcsname\\relax\\leavevmode ${note}\\fi\n`),
      };
    }
    const eps = name.match(/^(.+)-eps-converted-to\.pdf$/i)?.[1];
    if (eps) {
      return {
        as: name, message: `"${eps}.eps": EPS images can't be shown. Save it as PDF or PNG.`,
        bytes: placeholderImage('EPS image, not supported', eps + '.eps'),
      };
    }
    if (IMAGE.test(name) || !/\.\w{1,4}$/.test(name)) {
      return {
        as: IMAGE.test(name) ? name : name + '.pdf', message: `Image "${name}" not found. A placeholder is shown.`,
        bytes: placeholderImage('Missing image', name),
      };
    }
    return null;
  }

  // "a/../b" -> "b", or null if it leaves the paper's folder
  #inside(path) {
    const parts = [];
    for (const part of path.split('/')) {
      if (part === '..') { if (!parts.length) return null; parts.pop(); }
      else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
  }

  get files() { return [...this.#files].map(([path, { bytes }]) => [path, bytes]); }

  // Define the unknown commands right after \begin{document}, on the same line to keep the line numbers.
  prepareMain(bytes) {
    if (!this.#commands.size) return bytes;
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte); // any encoding stays as it is
    const start = text.match(/^(?:[^%\n]|\\%)*?\\begin\s*\{document\}/m);
    if (!start) return bytes;
    const definitions = [...this.#commands].map(name =>
      `\\protected\\def\\${name}{\\errmessage{Undefined command \\string\\${name}}\\mbox{${inRed(`\\ttfamily\\string\\${name}`)}}}`).join('');
    const end = start.index + start[0].length;
    return Uint8Array.from(text.slice(0, end) + definitions + text.slice(end), char => char.charCodeAt(0));
  }

  // All faults, for the list above the PDF: [{ severity, file, line, message }]
  problems(log, bibliographyLog = '', others = []) {
    const list = [...this.#files.values()].map(({ name, message }) => ({ severity: 'error', ...this.#find(name), message }));
    return [...list, ...errorsIn(log), ...bibliographyErrorsIn(bibliographyLog), ...others, ...warningsIn(log)];
  }
}

function undefinedCommands(log) {
  return [...log.matchAll(/Undefined control sequence\.\r?\n(.*)/g)]
    .map(([, context]) => context.match(/\\([A-Za-z]+)\s*$/)?.[1]).filter(Boolean);
}

// minted without its outside program: it prints the code anyway
const NO_COLOURS = /^Package minted Error: (Cannot highlight code|Missing definition for highlighting style)/;

function errorsIn(log) {
  const errors = [];
  const seen = new Set();
  const lines = log.split('\n');
  lines.forEach((text, i) => {
    const located = text.match(/^(\S.*?\.\w+):(\d+): (.*)$/);
    const plain = text.match(/^! (.*)$/);
    if (!located && !plain) return;
    let message = (located ? located[3] : plain[1]).replace(/^LaTeX Error: /, '');
    // Some classes put blank lines before the text.
    const own = message.trim();
    if (!own) message = lines.slice(i + 1, i + 10).find(line => line.trim())?.trim() ?? 'Unknown error.';
    // Others put the text on the next lines: "(package)   text"
    if (/^Package \S+ Error:$/.test(own)) message = `${own} ${lines.slice(i + 1, i + 4).map(line => line.match(/^\(\S+\) +(.*)/)?.[1] ?? '').join(' ').split(/; | {2}/)[0].trim()}`;
    if (/^\s*==>|^Emergency stop/.test(message)) return; // only says that LaTeX gave up
    if (NO_COLOURS.test(message)) return; // one warning is enough
    if (message.startsWith('Undefined control sequence')) {
      const name = lines[i + 1]?.match(/\\([A-Za-z@]+)\s*$/)?.[1];
      if (name) message = `Undefined command \\${name}.`;
    } else if (own && !/^(Undefined command|Environment|File|Package)/.test(message)) {
      // "l.12 ...text before the error"
      const context = lines.slice(i + 1, i + 15).find(line => /^l\.\d+ /.test(line))?.replace(/^l\.\d+ /, '').trim();
      if (context && context !== '^^M') message += ' At: ' + context.slice(-60);
    }
    const missing = message.match(/^File [`'](.+?)\.cls' not found/)?.[1];
    if (missing) message = `The document class "${missing}" is not included in LaTeXMex. Add ${missing}.cls to the paper's folder.`;
    const error = { severity: 'error', file: located?.[1].replace(/^\.\//, ''), line: located && Number(located[2]), message };
    const key = JSON.stringify(error);
    if (!seen.has(key)) errors.push(error);
    seen.add(key);
  });
  if (/^No pages of output\.$/m.test(log)) {
    errors.push({ severity: 'error', message: 'The paper has no text to show, so LaTeX made no pages.' });
  }
  return errors;
}

function bibliographyErrorsIn(log) {
  const biber = [...log.matchAll(/^ERROR - (.*)$/gm)].map(([, message]) => ({ severity: 'error', message: 'Biber: ' + message.replace(/^BibTeX subsystem: \S+\.utf8, line/, 'fault in a .bib file, near line') }));
  const bibtex = [...log.matchAll(/^(.+)---line (\d+) of file (.+)$/gm)]
    .filter(([, message]) => !message.startsWith('Warning'))
    .map(([, message, line, file]) => ({ severity: 'error', file: file.trim(), line: Number(line), message: 'BibTeX: ' + message }));
  return [...bibtex, ...biber];
}

function warningsIn(log) {
  const names = pattern => [...new Set([...log.matchAll(pattern)].map(match => match[1]))];
  const warnings = [];
  const add = (text, list) => { if (list.length) warnings.push({ severity: 'warning', message: `${text}: ${list.join(', ')}` }); };
  add('Text ignored, because it must start on a new line', [...log.matchAll(/Characters dropped after [`'](.+?)' on input line (\d+)/g)]
    .map(([, after, line]) => `after ${after} on line ${line}`));
  if (/Package minted Error: (Cannot highlight|Missing definition)/.test(log)) {
    warnings.push({ severity: 'warning', message: "minted shows code without colours here: they need an outside program, which can't run in Chrome." });
  }
  add('Citations not found', names(/Citation [`'](.+?)' .*undefined/g));
  add('References not found', names(/Reference [`'](.+?)' .*undefined/g));
  add('Labels defined more than once', names(/Label [`'](.+?)' multiply defined/g));
  return warnings;
}
