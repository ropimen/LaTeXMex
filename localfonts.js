// The fonts installed on this PC, for papers that ask for one that is not included.
// Chrome asks the reader for permission once. The fonts are only read, and stay on this PC.

// Other names of Windows fonts, without spaces
const ALIASES = {
  宋体: 'simsun', 新宋体: 'nsimsun', 黑体: 'simhei', 楷体: 'kaiti', simkai: 'kaiti', 仿宋: 'fangsong', simfang: 'fangsong',
  等线: 'dengxian', 微软雅黑: 'microsoftyahei', msyh: 'microsoftyahei', 新細明體: 'pmingliu', 細明體: 'mingliu', 微軟正黑體: 'microsoftjhenghei',
  ms明朝: 'msmincho', msp明朝: 'mspmincho', msゴシック: 'msgothic', mspゴシック: 'mspgothic', 游明朝: 'yumincho', 游ゴシック: 'yugothic', メイリオ: 'meiryo',
};
const plain = name => name.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '');

let fonts = null;   // every face on this PC: [FontData]
let missed = false; // a paper asked while the tab was hidden, when Chrome refuses

async function access() { // 'granted', 'prompt' (not asked yet) or 'denied'
  if (!('queryLocalFonts' in window)) return 'denied';
  return (await navigator.permissions.query({ name: 'local-fonts' })).state;
}

// After a click: let Chrome ask.
export async function askAccess() {
  const list = await queryLocalFonts().catch(() => []); // empty if the reader says no
  if (list.length) fonts = list;
}

// For each name { name, faces: { regular, bold, italic, boldItalic } }, without the names that are not on this PC.
// lua: they are for LuaLaTeX.
export async function findFonts(names, lua) {
  const state = await access();
  if (state !== 'granted') return { access: state, found: [] };
  try {
    fonts ??= await queryLocalFonts();
  } catch {
    missed = true;
    return { access: 'later', found: [] };
  }
  const found = [];
  for (const name of names) {
    const faces = facesOf(name);
    if (!faces) continue;
    for (const [style, font] of Object.entries(faces)) {
      faces[style] = { name: font.postscriptName, bytes: oneFont(new Uint8Array(await (await font.blob()).arrayBuffer()), font.postscriptName, lua) };
    }
    found.push({ name, faces });
  }
  return { access: state, found };
}

// True once if a paper has to be compiled again now that the tab is visible.
export function wasMissed() {
  const again = missed && !document.hidden;
  if (again) missed = false;
  return again;
}

function facesOf(name) {
  const bare = plain(name.replace(/\.(ttf|otf|ttc)$/i, '')).replace(/_gb2312$/, '');
  const wanted = ALIASES[bare] ?? bare;
  let family = fonts.filter(font => plain(font.family) === wanted);
  const exact = family.length ? null : fonts.find(font => [font.fullName, font.postscriptName].some(other => plain(other) === wanted));
  if (exact) family = fonts.filter(font => font.family === exact.family);
  if (!family.length) return null;
  // The names of styles can be in the language of Windows; PostScript names are always English.
  const text = font => font.postscriptName.slice(font.postscriptName.indexOf('-') + 1) + ' ' + font.style;
  const slanted = font => /italic|oblique/i.test(text(font));
  const weight = font => {
    const style = text(font);
    return /thin|hairline/i.test(style) ? 100 : /(semi|demi) ?light/i.test(style) ? 350 : /light/i.test(style) ? 300 : /medium/i.test(style) ? 500
      : /(semi|demi) ?bold|demi/i.test(style) ? 600 : /black|heavy|(extra|ultra) ?bold/i.test(style) ? 900 : /bold/i.test(style) ? 700 : 400;
  };
  const nearest = (list, goal) => list.filter(font => !/narrow|condensed/i.test(text(font)))
    .sort((a, b) => Math.abs(weight(a) - goal) - Math.abs(weight(b) - goal))[0];
  const upright = family.filter(font => !slanted(font)), italic = family.filter(slanted);
  const faces = {
    regular: exact ?? nearest(upright, 400) ?? family[0],
    bold: nearest(upright.filter(font => weight(font) >= 600), 700),
    italic: nearest(italic.filter(font => weight(font) < 600), 400),
    boldItalic: nearest(italic.filter(font => weight(font) >= 600), 700),
  };
  for (const style in faces) if (!faces[style]) delete faces[style];
  return faces;
}

// The font as an ordinary file with one font. A .ttc file holds several.
function oneFont(bytes, name, lua) {
  const view = new DataView(bytes.buffer);
  const tablesAt = start => Array.from({ length: view.getUint16(start + 4) }, (_, i) => {
    const at = start + 12 + 16 * i;
    return { at, tag: String.fromCharCode(...bytes.subarray(at, at + 4)), offset: view.getUint32(at + 8), length: view.getUint32(at + 12) };
  });
  const nameOf = start => {
    const table = tablesAt(start).find(({ tag }) => tag === 'name')?.offset;
    for (let i = 0; table && i < view.getUint16(table + 2); i++) {
      const at = table + 6 + 12 * i;
      if (view.getUint16(at + 6) !== 6) continue; // 6: PostScript name
      const from = table + view.getUint16(table + 4) + view.getUint16(at + 10);
      return String.fromCharCode(...bytes.subarray(from, from + view.getUint16(at + 8)).filter(Boolean));
    }
  };
  let start = 0;
  const several = view.getUint32(0) === 0x74746366; // "ttcf"
  if (several) {
    const starts = Array.from({ length: view.getUint32(8) }, (_, i) => view.getUint32(12 + 4 * i));
    start = starts.find(at => nameOf(at) === name) ?? starts[0];
  }
  let tables = tablesAt(start);
  // LuaLaTeX runs out of memory on the spacing rules of some very large fonts, such as Yu Gothic.
  const characters = view.getUint16(tables.find(({ tag }) => tag === 'maxp').offset + 4);
  const large = lua && characters > 10_000;
  if (large) tables = tables.filter(({ tag }) => tag !== 'GPOS');
  if (!several && !large) return bytes;

  const padded = length => (length + 3) & ~3;
  let to = 12 + 16 * tables.length;
  const font = new Uint8Array(tables.reduce((size, { length }) => size + padded(length), to));
  const out = new DataView(font.buffer);
  font.set(bytes.subarray(start, start + 12));
  out.setUint16(4, tables.length);
  tables.forEach(({ at, offset, length }, i) => {
    font.set(bytes.subarray(at, at + 16), 12 + 16 * i);
    font.set(bytes.subarray(offset, offset + length), to);
    out.setUint32(12 + 16 * i + 8, to);
    to += padded(length);
  });
  return font;
}
