// Shows the PDF. A new version is prepared out of sight and swapped in at the same place.
import * as pdfjsLib from './vendor/pdfjs/build/pdf.min.mjs';

globalThis.pdfjsLib = pdfjsLib; // the viewer component reads the library from here
const { EventBus, PDFViewer, PDFLinkService, PDFFindController } = await import('./vendor/pdfjs/web/pdf_viewer.mjs');

const asset = path => new URL('vendor/pdfjs/' + path, location.href).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = asset('build/pdf.worker.min.mjs');
const pdfWorker = new pdfjsLib.PDFWorker();
const RENDERED = 3;

class Layer {
  constructor(parent, onPage, onFind) {
    this.closed = new AbortController();
    this.container = document.createElement('div');
    this.container.className = 'layer';
    this.container.tabIndex = 0;
    const pages = document.createElement('div');
    pages.className = 'pdfViewer';
    this.container.append(pages);
    this.container.style.visibility = 'hidden';
    parent.append(this.container);

    this.events = new EventBus();
    this.links = new PDFLinkService({ eventBus: this.events, externalLinkTarget: 2 }); // 2: new tab
    this.finder = new PDFFindController({ eventBus: this.events, linkService: this.links });
    this.viewer = new PDFViewer({
      container: this.container, viewer: pages, eventBus: this.events, linkService: this.links,
      findController: this.finder, abortSignal: this.closed.signal,
    });
    this.links.setViewer(this.viewer);
    this.events.on('pagechanging', onPage);
    for (const name of ['updatefindmatchescount', 'updatefindcontrolstate']) {
      this.events.on(name, ({ matchesCount }) => onFind(matchesCount));
    }
  }

  async load(data, scale) {
    this.task = pdfjsLib.getDocument({
      data, worker: pdfWorker, wasmUrl: asset('wasm/'), standardFontDataUrl: asset('standard_fonts/'), cMapUrl: asset('cmaps/'),
    });
    const pdf = this.pdf = await this.task.promise;
    this.events.on('pagesinit', () => { this.viewer.currentScaleValue = scale; });
    const loaded = this.#next('pagesloaded');
    this.viewer.setDocument(pdf);
    this.links.setDocument(pdf);
    await loaded;
  }

  #next(name) {
    return new Promise(resolve => this.events.on(name, resolve, { once: true }));
  }

  // Position as page + part of that page, so that changes on other pages don't move it.
  get position() {
    const top = this.container.getBoundingClientRect().top;
    for (let i = 0; i < this.viewer.pagesCount; i++) {
      const box = this.viewer.getPageView(i).div.getBoundingClientRect();
      if (box.bottom > top) return { page: i, part: (top - box.top) / box.height, left: this.container.scrollLeft };
    }
    return { page: 0, part: 0, left: 0 };
  }

  set position({ page, part, left }) {
    const last = this.viewer.pagesCount - 1;
    const box = this.viewer.getPageView(Math.min(page, last)).div.getBoundingClientRect();
    const top = this.container.getBoundingClientRect().top;
    // Rounded, because Chrome cuts off fractions and the view would creep up with each refresh.
    this.container.scrollTop = Math.round(this.container.scrollTop + box.top - top + (page > last ? 0 : part * box.height));
    this.container.scrollLeft = left;
    this.viewer.update();
  }

  // Wait until the page in view is drawn. Hidden tabs don't draw, so don't wait there.
  async drawn(page) {
    const view = this.viewer.getPageView(Math.min(page, this.viewer.pagesCount - 1));
    const limit = performance.now() + 3000;
    while (!document.hidden && view.renderingState !== RENDERED && performance.now() < limit) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }

  close() {
    this.closed.abort();
    this.viewer.setDocument(null);
    this.links.setDocument(null);
    this.container.remove();
    this.task?.destroy();
  }
}

export class PdfView {
  #layer = null;

  // onPlace(page, x, y): a double-click, in PDF points from the top left corner of the page
  constructor(parent, onPage, onFind, onPlace) {
    this.parent = parent;
    this.onFind = onFind;
    this.onPage = () => {
      const viewer = this.#layer?.viewer;
      onPage(viewer ? { page: viewer.currentPageNumber, pages: viewer.pagesCount, scale: viewer.currentScale } : null);
    };
    parent.addEventListener('dblclick', event => {
      const page = event.target.closest('.page');
      if (!page || event.target.closest('a')) return;
      const number = Number(page.dataset.pageNumber);
      const { viewport } = this.#layer.viewer.getPageView(number - 1);
      const box = page.getBoundingClientRect();
      const [x, y] = viewport.convertToPdfPoint(event.clientX - box.left - page.clientLeft, event.clientY - box.top - page.clientTop);
      onPlace(number, x - viewport.viewBox[0], viewport.viewBox[3] - y);
    });
    const fit = () => { if (this.#layer?.viewer.currentScaleValue === 'page-width') this.zoom('fit'); };
    new ResizeObserver(fit).observe(parent);
    parent.addEventListener('wheel', event => {
      if (!event.ctrlKey || !this.#layer) return;
      event.preventDefault();
      this.zoom(event.deltaY < 0 ? 'in' : 'out');
    }, { passive: false });
  }

  async show(data) {
    const old = this.#layer;
    const layer = new Layer(this.parent, this.onPage, this.onFind);
    try {
      await layer.load(data, old?.viewer.currentScaleValue ?? 'page-width');
      if (old) {
        layer.position = old.position;
        await layer.drawn(old.position.page);
        // The reader may have scrolled or zoomed meanwhile.
        if (layer.viewer.currentScaleValue !== old.viewer.currentScaleValue) layer.viewer.currentScaleValue = old.viewer.currentScaleValue;
        layer.position = old.position;
      }
    } catch (error) {
      layer.close();
      throw error;
    }
    const focused = old?.container.contains(document.activeElement);
    layer.container.style.visibility = '';
    this.#layer = layer;
    old?.close();
    if (focused) layer.container.focus({ preventScroll: true });
    this.onPage();
  }

  clear() {
    this.#layer?.close();
    this.#layer = null;
    this.onPage();
  }

  zoom(how) {
    const viewer = this.#layer?.viewer;
    if (!viewer) return;
    if (how === 'in') viewer.increaseScale();
    else if (how === 'out') viewer.decreaseScale();
    else viewer.currentScaleValue = 'page-width';
    this.onPage();
  }

  goToPage(number) {
    if (this.#layer) this.#layer.viewer.currentPageNumber = Math.min(Math.max(1, number), this.#layer.viewer.pagesCount);
  }

  // step: 0 for a new search, 1 or -1 for the next or previous match
  find(query, step = 0) {
    this.#layer?.events.dispatch('find', {
      source: this, type: step ? 'again' : '', query, findPrevious: step < 0,
      highlightAll: true, caseSensitive: false, entireWord: false, matchDiacritics: false,
    });
  }

  endFind() { this.#layer?.events.dispatch('findbarclose', { source: this }); }

  // The PDF's bookmarks: [{ title, dest, items }]
  async contents() { return await this.#layer?.pdf.getOutline() ?? []; }
  goTo(destination) { this.#layer?.links.goToDestination(destination); }

  async data() { return this.#layer?.pdf.getData(); }
}
