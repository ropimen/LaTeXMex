import { Compiler } from './compiler.js';
import { Folder, loadLast, saveLast } from './folder.js';
import { showLicences } from './licences.js';
import { askAccess, wasMissed } from './localfonts.js';
import { exampleFolder } from './packaged.js';
import { PdfView } from './pdfview.js';
import { SourceMap } from './synctex.js';

const $ = id => document.getElementById(id);
const compiler = new Compiler();
const view = new PdfView($('pdf'), info => {
  $('tools').hidden = !info;
  if (!info) return;
  $('zoom').textContent = Math.round(info.scale * 100) + '%';
  if (document.activeElement !== $('page')) $('page').value = info.page;
  $('page').max = info.pages;
  $('pages').textContent = 'of ' + info.pages;
}, ({ current, total }) => {
  $('matches').textContent = !$('query').value ? '' : total ? `${current} of ${total}` : 'No matches';
}, showSource);

if (/^mac/i.test(navigator.userAgentData?.platform ?? navigator.platform)) {
  for (const button of document.querySelectorAll('[title*="Ctrl+"]')) button.title = button.title.replace('Ctrl+', '⌘');
}

let sources = null;     // finds the source line of a place in the PDF
let folder = null;
let main = null;
let watcher = null;
let reset = true;       // the compiler must forget its files
let running = false;
let again = false;      // something changed during a compile
let force = false;      // compile again even if no file changed

function setStatus(state, text, detail = '') {
  $('status').dataset.state = state;
  $('status').textContent = text;
  $('status').title = detail;
}

// The list above the PDF. It opens for new errors, and stays closed if the reader closed it.
let shownProblems = '';
function showProblems(problems, log = '') {
  $('problems').hidden = !problems.length;
  const errors = problems.filter(problem => problem.severity === 'error').length;
  $('problems').classList.toggle('mild', !errors);
  const count = problems.length === 1 ? '1 problem' : problems.length + ' problems';
  $('count').textContent = errors ? count : count + ' (warnings)';
  $('list').replaceChildren(...problems.slice(0, 100).map(({ severity, file, line, message }) => {
    const item = document.createElement('li');
    item.className = severity;
    if (file) {
      const place = document.createElement('strong');
      place.textContent = line ? `${file}:${line}` : file;
      item.append(place, ' ');
    }
    item.append(message);
    return item;
  }));
  $('usefonts').hidden = !problems.some(problem => problem.canAsk);
  $('log').hidden = !log;
  $('logtext').textContent = log;
  const key = JSON.stringify(problems.map(problem => problem.message));
  if (key !== shownProblems) $('problems').open = errors > 0;
  shownProblems = key;
}
const showError = message => showProblems([{ severity: 'error', message }]);

async function showContents() {
  const outline = await view.contents();
  $('contents').hidden = !outline.length;
  const list = items => {
    const ul = document.createElement('ul');
    ul.append(...items.map(({ title, dest, items }) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.textContent = title;
      button.onclick = () => view.goTo(dest);
      li.append(button);
      if (items.length) li.append(list(items));
      return li;
    }));
    return ul;
  };
  $('outline').replaceChildren(list(outline));
  if (!outline.length) $('outline').hidden = true;
}

// After a double-click on the PDF: which file and line made this text?
async function showSource(page, x, y) {
  const found = await sources?.find(page, x, y).catch(() => null);
  const text = found && folder.line(found.file, found.line);
  $('source').hidden = false;
  $('copy').hidden = text == null;
  $('copy').textContent = 'Copy';
  $('place').textContent = text == null ? '' : `${found.file}:${found.line}`;
  $('line').textContent = text ?? (found?.file ? `LaTeX made this from ${found.file.split('/').pop()}` : 'No source line found here');
}

async function openFolder(handle, chosenMain = null) {
  watcher?.terminate();
  folder = new Folder(handle);
  main = chosenMain;
  reset = true;
  view.clear();
  sources = null;
  $('source').hidden = true;
  $('outline').hidden = true;
  showProblems([]);
  $('start').hidden = true;
  $('foldername').textContent = folder.name;
  document.title = folder.name + ' - LaTeXMex';
  if (!handle.packaged) { // the example can't change, and is not a project to reopen
    await saveLast({ handle, main });
    watcher = new Worker('watcher-worker.js');
    watcher.onmessage = () => refresh();
    watcher.postMessage(handle);
  }
  await refresh();
}

function chooseMain() {
  const candidates = folder.mainFiles();
  if (!candidates.includes(main)) {
    main = candidates.length === 1 || candidates[0] === 'main.tex' ? candidates[0]
      : candidates.includes('main.tex') ? 'main.tex' : null;
    if (!folder.handle.packaged) saveLast({ handle: folder.handle, main });
  }
  const options = candidates.map(path => new Option(path, path, false, path === main));
  if (!main) options.unshift(new Option('Choose the main file', '', true, true));
  $('main').replaceChildren(...options);
  $('main').hidden = candidates.length < 2;
  if (!candidates.length) {
    setStatus('error', 'No main file');
    showError(`No .tex file with \\documentclass in "${folder.name}".`);
  } else if (!main) {
    setStatus('idle', 'Choose the main file');
    showProblems([]);
  }
  return main;
}

// Compile if something changed. Only one at a time: changes meanwhile give one more run.
let unsent = new Map(); // changes the compiler doesn't have yet
async function refresh(always = false) {
  if (!folder) return;
  force ||= always;
  if (running) { again = true; return; }
  running = true;
  const current = folder;
  try {
    if (reset) { current.forget(); unsent = new Map(); }
    const changes = await current.changes();
    if (current !== folder) return;
    for (const change of changes) unsent.set(change.path, change);
    const before = main;
    if (!chooseMain()) return;
    // The main file's own PDF is a result of compiling elsewhere, not a source.
    unsent.delete(main.replace(/\.[^.]*$/, '.pdf'));
    if (!unsent.size && !force && !reset && main === before) return;
    force = false;

    setStatus('busy', $('status').dataset.state === 'loading' ? 'Loading LaTeX' : 'Compiling');
    const job = { main, reset, changes: [...unsent.values()] };
    unsent = new Map();
    reset = false;
    const result = await compiler.compile(job);
    if (current !== folder) return;
    if (result.restarted) reset = true;
    showProblems(result.problems, result.log);
    if (result.pdf) {
      await view.show(result.pdf);
      sources = result.synctex && new SourceMap(result.synctex, result.root);
      $('source').hidden = true; // the lines may have moved
      await showContents();
      setStatus(result.problems.length ? 'warning' : 'ok', 'Up to date ' + new Date().toLocaleTimeString([], { hour12: false }),
        `${result.ms} ms, LaTeX ran ${result.passes} times`);
      $('status').dataset.passes = result.passes;
    } else {
      setStatus('error', 'No new PDF');
    }
  } catch (error) {
    if (current !== folder) return;
    setStatus('error', 'No new PDF');
    const lost = error.name === 'NotFoundError' || error.name === 'NotAllowedError';
    showError(lost ? `The folder "${current.name}" can't be read any more. Choose it again.` : error.message);
  } finally {
    running = false;
    if (again || current !== folder) { again = false; refresh(); }
  }
}

async function pickFolder() {
  try {
    await openFolder(await showDirectoryPicker({ id: 'latexmex', mode: 'read' }));
  } catch (error) {
    if (error.name !== 'AbortError') showError(error.message);
  }
}

$('choose').onclick = pickFolder;
$('folder').onclick = pickFolder;
$('example').onclick = async () => openFolder(await exampleFolder());
$('showlicences').onclick = () => showLicences();
$('licencesback').onclick = () => showLicences();
$('licencesclose').onclick = () => $('licences').close();
$('main').onchange = () => {
  main = $('main').value;
  if (!folder.handle.packaged) saveLast({ handle: folder.handle, main });
  refresh(true);
};
$('out').onclick = () => view.zoom('out');
$('in').onclick = () => view.zoom('in');
$('fit').onclick = () => view.zoom('fit');
$('page').onchange = () => { view.goToPage($('page').valueAsNumber || 1); $('page').blur(); };
$('contents').onclick = () => { $('outline').hidden = !$('outline').hidden; };

async function savePdf() {
  const data = await view.data();
  if (!data) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
  link.download = main.split('/').pop().replace(/\.[^.]*$/, '.pdf');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
$('save').onclick = savePdf;

$('usefonts').onclick = async event => {
  event.preventDefault(); // don't open the list too
  await askAccess();
  compiler.forgetFonts();
  refresh(true);
};

$('copy').onclick = async () => {
  await navigator.clipboard.writeText($('place').textContent);
  $('copy').textContent = 'Copied';
};
$('pdf').addEventListener('pointerdown', event => { if (!event.target.closest('#source')) $('source').hidden = true; });

function openFind(open) {
  if ($('tools').hidden) return;
  $('findbar').hidden = !open;
  if (open) { $('query').select(); $('query').focus(); if ($('query').value) view.find($('query').value); }
  else { view.endFind(); $('matches').textContent = ''; }
}
$('find').onclick = () => openFind($('findbar').hidden);
$('query').oninput = () => view.find($('query').value);
$('query').onkeydown = event => { if (event.key === 'Enter') view.find($('query').value, event.shiftKey ? -1 : 1); };
$('previous').onclick = () => view.find($('query').value, -1);
$('next').onclick = () => view.find($('query').value, 1);

addEventListener('keydown', event => {
  if (event.key === 'Escape') { $('source').hidden = true; if (!$('findbar').hidden) openFind(false); return; }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || $('tools').hidden) return;
  const action = {
    f: () => openFind(true), s: savePdf,
    '+': () => view.zoom('in'), '=': () => view.zoom('in'), '-': () => view.zoom('out'), 0: () => view.zoom('fit'),
  }[event.key.toLowerCase()];
  if (!action) return;
  event.preventDefault();
  action();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const missed = wasMissed();
  if (missed) compiler.forgetFonts();
  refresh(missed);
});

// A folder can also be dropped on the page.
addEventListener('dragover', event => event.preventDefault());
addEventListener('drop', async event => {
  event.preventDefault();
  const handle = await event.dataTransfer.items[0]?.getAsFileSystemHandle?.();
  if (handle?.kind === 'directory') await openFolder(handle);
  else if (handle) showError('Drop the folder of the paper, not a single file: LaTeX also needs its images and other files.');
});

// Start with the last folder, if there is one.
const last = await loadLast().catch(() => null);
if (last) {
  const access = { mode: 'read' };
  if (await last.handle.queryPermission(access) === 'granted') {
    await openFolder(last.handle, last.main);
  } else {
    $('reopen').disabled = false;
    $('reopen').querySelector('b').textContent = `Reopen “${last.handle.name}”`;
    $('reopen').querySelector('small').textContent = 'Your last project';
    $('reopen').classList.add('main'); // the most likely choice
    $('choose').classList.remove('main');
    $('reopen').onclick = async () => {
      if (await last.handle.requestPermission(access) === 'granted') await openFolder(last.handle, last.main);
    };
  }
}
if (!folder) $('start').hidden = false;
