// Finds the source line of a place in the PDF, with the SyncTeX data that LaTeX writes next to it.
const UNITS_PER_POINT = 65781.76; // TeX's scaled points in one PDF point
const FAR = 30 * UNITS_PER_POINT;

export class SourceMap {
  #packed;
  #root;
  #text = null;

  // packed: the .synctex.gz file. root: the folder in it that holds the paper.
  constructor(packed, root) {
    this.#packed = packed;
    this.#root = root + '/';
  }

  // x and y in PDF points from the top left corner of the page. Gives { file, line } or null.
  async find(page, x, y) {
    const text = await (this.#text ??= new Response(
      new Blob([this.#packed]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
    const start = text.indexOf(`\n{${page}\n`);
    if (start < 0) return null;
    const offset = axis => Number(text.match(new RegExp(`^${axis} Offset:(-?\\d+)`, 'm'))?.[1] ?? 0); // XeLaTeX has one
    const mark = nearestMark(text.slice(start + 1, text.indexOf(`\n}${page}\n`, start)).split('\n'),
      x * UNITS_PER_POINT - offset('X'), y * UNITS_PER_POINT - offset('Y'));
    if (!mark) return null;
    const path = text.match(new RegExp(`^Input:${mark.tag}:(.*)$`, 'm'))?.[1] ?? '';
    return { file: this.#inPaper(path), line: mark.line };
  }

  #inPaper(path) {
    const parts = [];
    for (const part of path.replace(this.#root, '').split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return parts.join('/');
  }
}

// The page is boxes in boxes. Take the smallest line of text around the place, or the closest one,
// and in it the closest thing that has a source line.
function nearestMark(records, x, y) {
  const open = [];
  let best = null;
  let v = 0;
  const number = text => { if (text !== '=') v = Number(text); return v; }; // "=" repeats the last height
  for (const record of records) {
    const kind = record[0];
    if (kind === ']' || kind === ')') {
      const box = open.pop();
      if (box?.kind !== '(' || !box.marks.length) continue;
      // A box has the line where its paragraph ends. LuaLaTeX gives some spaces in it a later line, of the page's end.
      const marks = box.marks.filter(mark => mark.tag !== box.tag || mark.line <= box.line);
      const aside = Math.max(box.left - x, 0, x - box.right) + Math.max(box.top - y, 0, y - box.bottom);
      const size = (box.right - box.left) * (box.bottom - box.top);
      if (aside < FAR && (!best || aside < best.aside || (aside === best.aside && size < best.size))) {
        best = { aside, size, marks: marks.length ? marks : box.marks };
      }
      continue;
    }
    const found = record.match(/^[[(vhxkgr$](\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+|=)(?::(-?\d+),(-?\d+),(-?\d+))?/);
    if (!found) continue;
    const [, tag, line, h, height, width, above, below] = found;
    const left = Number(h);
    const base = number(height);
    if (kind !== '[') open.at(-1)?.marks.push({ tag, line: Number(line), h: left });
    if (kind === '[' || kind === '(') {
      open.push({
        kind, tag, line: Number(line), marks: [],
        left, right: left + Number(width), top: base - Number(above), bottom: base + Number(below),
      });
    }
  }
  return best?.marks.reduce((a, b) => Math.abs(b.h - x) < Math.abs(a.h - x) ? b : a) ?? null;
}
