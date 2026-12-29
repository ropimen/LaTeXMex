// Reads the paper's folder. Never writes to it.

// What a document can use. Build output such as .aux and .log is left out.
const USED = new Set(`tex ltx tikz pgf bib bbl bst cls clo sty def cfg fd ldf
  png jpg jpeg pdf eps csv dat txt tsv
  ttf otf ttc pfb tfm vf map enc
  py js ts c h cpp hpp java m r jl sh sql json xml html css yaml yml md`.split(/\s+/));
const SKIPPED_FOLDERS = new Set(['node_modules', '__pycache__']);
const MAX_FILES = 5000;
const MAX_SIZE = 50 * 1024 * 1024;

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export class Folder {
  #seen = new Map();    // path -> "size:time" of what the compiler has
  #sources = new Map(); // path -> text, for .tex files

  constructor(handle) {
    this.handle = handle;
    this.name = handle.name;
  }

  forget() { this.#seen.clear(); }

  // What changed since the last call: [{ path, contents }], contents null if deleted.
  async changes() {
    const now = new Map();
    await this.#list(this.handle, '', now);
    const changes = [];
    for (const [path, handle] of now) {
      const read = await this.#read(handle, this.#seen.get(path));
      if (!read) { now.delete(path); continue; }
      now.set(path, read.stamp);
      if (!read.contents) continue;
      if (/\.(tex|ltx)$/i.test(path)) this.#sources.set(path, new TextDecoder().decode(read.contents));
      changes.push({ path, contents: read.contents });
    }
    for (const path of this.#seen.keys()) {
      if (now.has(path)) continue;
      this.#sources.delete(path);
      changes.push({ path, contents: null });
    }
    this.#seen = now;
    return changes;
  }

  async #list(folder, prefix, found) {
    for await (const [name, handle] of folder.entries()) {
      if (name.startsWith('.') || SKIPPED_FOLDERS.has(name)) continue;
      if (handle.kind === 'directory') await this.#list(handle, prefix + name + '/', found);
      else if (USED.has(name.split('.').pop().toLowerCase())) found.set(prefix + name, handle);
      if (found.size > MAX_FILES) throw new Error(`"${this.name}" has more than ${MAX_FILES} files. Choose the paper's own folder.`);
    }
  }

  // An editor may be writing the file at this moment, so try a few times.
  async #read(handle, seen) {
    for (let attempt = 1; ; attempt++) {
      try {
        const file = await handle.getFile();
        const stamp = `${file.size}:${file.lastModified}`;
        if (stamp === seen) return { stamp };
        if (file.size > MAX_SIZE) return null;
        return { stamp, contents: new Uint8Array(await file.arrayBuffer()) };
      } catch (error) {
        if (error.name === 'NotFoundError') return null;
        if (attempt === 3) throw error;
        await pause(100);
      }
    }
  }

  // One line of a .tex file, or undefined
  line(path, number) { return this.#sources.get(path)?.split('\n')[number - 1]; }

  // Files that can be the main file, the most likely first.
  mainFiles() {
    const depth = path => path.split('/').length;
    return [...this.#sources]
      .filter(([, text]) => /^[^%\n]*\\documentclass(?!\s*\[[^\]]*\]\s*\{subfiles\})/m.test(text))
      .map(([path]) => path)
      .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  }
}

// The last folder, kept between Chrome sessions.
async function store(mode, action) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('latexMex', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = action(db.transaction('settings', mode).objectStore('settings'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
export const loadLast = () => store('readonly', settings => settings.get('last'));
export const saveLast = last => store('readwrite', settings => settings.put(last, 'last'));
