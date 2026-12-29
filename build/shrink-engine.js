// Makes the smaller engine/texlive-extra.js and engine/texlive-extra.data, without files that LaTeXMex doesn't use.
//   node build/shrink-engine.js <folder with the original texlive-extra.js and .data> <output folder>
// The originals are in the release named in THIRD_PARTY_LICENSES.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [from, to] = process.argv.slice(2);
const DIST = '/texlive/texmf-dist/';

// The files left out
const UNUSED = [/^fonts\/afm\/(?!urw\/)/, /^fonts\/source\//, /^tex\/latex-dev\//, /^tex\/context\/third\//, /^tex\/optex\/(?!pdfextra\/pdfextra\.opm$)/];
const unused = file => file.startsWith(DIST) && UNUSED.some(pattern => pattern.test(file.slice(DIST.length)));

function unpackLz4(source, target, at) {
  let i = 0, out = at;
  const more = () => { let sum = 0, byte; do { byte = source[i++]; sum += byte; } while (byte === 255); return sum; };
  while (i < source.length) {
    const token = source[i++];
    let count = token >> 4;
    if (count === 15) count += more();
    source.copy(target, out, i, i + count);
    i += count;
    out += count;
    if (i >= source.length) break;
    const back = source[i] | source[i + 1] << 8;
    i += 2;
    count = (token & 15) + 4;
    if (count === 19) count += more();
    for (let copy = out - back; count--;) target[out++] = target[copy++];
  }
}

// The .js file has two lists: how the .data file is compressed, and which file is where in it.
function read(base) {
  const js = fs.readFileSync(base + '.js', 'utf8'), data = fs.readFileSync(base + '.data');
  const compressedAt = js.indexOf('var compressedData = ') + 21, compressedEnd = js.indexOf('}', compressedAt) + 1;
  const compressed = JSON.parse(js.slice(compressedAt, compressedEnd));
  const metaAt = js.indexOf('loadPackage({"files"') + 12, metaEnd = js.indexOf('}', js.indexOf('"package_uuid"', metaAt)) + 1;
  const meta = JSON.parse(js.slice(metaAt, metaEnd));
  const all = Buffer.alloc((compressed.offsets.length + 1) * 2048);
  compressed.offsets.forEach((offset, i) => {
    const part = data.subarray(offset, offset + compressed.sizes[i]);
    if (compressed.successes[i]) unpackLz4(part, all, i * 2048);
    else part.copy(all, i * 2048);
  });
  const files = new Map(meta.files.map(file => [file.filename, all.subarray(file.start, file.end)]));
  return { js, compressedAt, compressedEnd, compressed, metaAt, metaEnd, meta, files };
}

// The engine has the program that compresses its data, so use that one.
function compressor() {
  const lines = fs.readFileSync(path.join(__dirname, '../engine/busytex.js'), 'utf8').split('\n');
  const start = lines.findIndex(line => /var MiniLZ4 = \(function/.test(line));
  const end = lines.findIndex((line, i) => i > start && /return MiniLZ4;/.test(line));
  const code = lines.slice(start, end + 1).join('\n').replace(/if \(typeof module.*\n?.*\n?.*\}/, '');
  return new Function('assert', code)((ok, message) => { if (!ok) throw Error(message); });
}

const old = read(path.join(from, 'texlive-extra'));

// ls-R is the list that LaTeX's file search uses.
const list = old.files.get(DIST + 'ls-R').toString('latin1').split('\n\n').filter(part => {
  const folder = /^\.\/(.+):(\n|$)/.exec(part)?.[1];
  return !folder || !unused(DIST + folder + '/x') || folder === 'tex/optex/pdfextra';
}).map(part => part.startsWith('./tex/optex/pdfextra:') ? './tex/optex/pdfextra:\npdfextra.opm' : part).join('\n\n');

const kept = [...old.files].filter(([file]) => !unused(file))
  .map(([file, bytes]) => [file, file === DIST + 'ls-R' ? Buffer.from(list, 'latin1') : bytes]);
let position = 0;
const files = kept.map(([filename, bytes]) => ({ filename, start: position, end: position += bytes.length }));
const all = Buffer.concat(kept.map(([, bytes]) => bytes));
const { data: packed, ...lists } = compressor().compressPackage(all.buffer.slice(all.byteOffset, all.byteOffset + all.length));
const data = Buffer.from(packed.buffer, packed.byteOffset, packed.length);

// Don't create the folders that are empty now.
const folders = new Set();
for (const [file] of kept) for (let folder = file; (folder = folder.slice(0, folder.lastIndexOf('/')));) folders.add(folder);
const start = old.js.slice(0, old.compressedAt).split('\n').filter(line => {
  const [, parent, name] = line.match(/createPath'?\]?\("([^"]*)", "([^"]*)"/) ?? [];
  if (name === undefined) return true;
  const folder = (parent === '/' ? '' : parent) + '/' + name;
  return folders.has(folder) || !unused(folder + '/x');
}).join('\n');

const compressed = Object.fromEntries(Object.keys(old.compressed).map(key => [key, key === 'data' ? null : lists[key]]));
const meta = { ...old.meta, files, remote_package_size: data.length, package_uuid: 'sha256-' + crypto.createHash('sha256').update(data).digest('hex') };
fs.mkdirSync(to, { recursive: true });
fs.writeFileSync(path.join(to, 'texlive-extra.js'), start + JSON.stringify(compressed)
  + old.js.slice(old.compressedEnd, old.metaAt) + JSON.stringify(meta) + old.js.slice(old.metaEnd));
fs.writeFileSync(path.join(to, 'texlive-extra.data'), data);

const made = read(path.join(to, 'texlive-extra'));
const wrong = kept.filter(([file, bytes]) => !made.files.get(file)?.equals(bytes));
if (wrong.length || made.files.size !== kept.length) throw Error('The new files are not right: ' + wrong.slice(0, 5).map(([file]) => file));
console.log(`Kept ${kept.length} of ${old.files.size} files.`);
