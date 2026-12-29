// The page's side of the compiler: starts the worker, stops it if it hangs.
import { findFonts } from './localfonts.js';
import { packagedFiles } from './packaged.js';

const TIME_LIMIT = 60_000;

export class Compiler {
  #worker;
  #ready;
  #pending = null;
  #nextId = 0;
  #extras;

  constructor() {
    this.#extras = packagedFiles('tex'); // available to all papers
    this.#start();
  }

  #start() {
    const worker = this.#worker = new Worker('compiler-worker.js');
    this.#ready = new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') resolve();
        else if (data.type === 'fatal') reject(new Error(data.message));
        else if (data.type === 'fonts') {
          // LuaLaTeX needs long for some fonts, but only the first time.
          sendFonts(worker, data).then(found => { if (found && data.lua) this.#pending?.moreTime(); });
        }
        else if (data.id === this.#pending?.id) this.#pending.resolve(data);
      };
      worker.onerror = event => reject(new Error(event.message || 'The LaTeX engine could not start.'));
    });
    this.#ready.catch(() => {});
    this.#extras.then(files => worker.postMessage({ type: 'extras', files }));
  }

  // Look again for the fonts of this PC at the next compile.
  forgetFonts() { this.#worker.postMessage({ type: 'forget-fonts' }); }

  // changes: [{ path, contents }], with contents null for a deleted file.
  // The result has `restarted: true` if the worker lost its files and needs them all again.
  async compile({ main, reset, changes }) {
    await this.#extras;
    await this.#ready;
    const id = this.#nextId++;
    let timer, limit = TIME_LIMIT;
    const result = await new Promise(resolve => {
      const wait = () => { clearTimeout(timer); timer = setTimeout(() => resolve({ timedOut: true, log: '' }), limit); };
      this.#pending = { id, resolve, moreTime() { limit = 2 * TIME_LIMIT; wait(); } };
      wait();
      this.#worker.postMessage({ type: 'compile', id, main, reset, changes },
        changes.flatMap(change => change.contents ? [change.contents.buffer] : []));
    });
    clearTimeout(timer);
    if (result.timedOut || result.crashed) {
      result.problems = [{ severity: 'error', message: result.crashed ? 'The LaTeX engine crashed. See the log.'
        : `Stopped after ${limit / 1000} seconds. Is there an endless loop in a macro?` }];
      this.#worker.terminate();
      this.#start();
      result.restarted = true;
    }
    return result;
  }
}

// The worker can't see the fonts of this PC, so it asks the page. True if there were any.
async function sendFonts(worker, { names, lua }) {
  const answer = await findFonts(names, lua).catch(() => ({ access: 'denied', found: [] }));
  worker.postMessage({ type: 'fonts', ...answer });
  return answer.found.length > 0;
}
