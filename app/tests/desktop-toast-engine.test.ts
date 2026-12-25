import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createToastEngine } = require(path.resolve('../desktop/ui/toast-engine.js'));

class MockStyle {
  private map = new Map<string, string>();
  setProperty(name: string, value: string) {
    this.map.set(name, value);
  }
  getPropertyValue(name: string) {
    return this.map.get(name) ?? '';
  }
  removeProperty(name: string) {
    this.map.delete(name);
  }
}

class MockNode {
  tagName: string;
  id = '';
  className = '';
  textContent = '';
  type = '';
  inert = false;
  offsetHeight = 62;
  style = new MockStyle();
  attributes = new Map<string, string>();
  children: MockNode[] = [];
  parentNode: MockNode | null = null;
  listeners = new Map<string, Array<(e?: Record<string, unknown>) => void>>();
  popoverOpen = false;
  isConnected = true;

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    if (name === 'class') this.className = value;
    if (name === 'id') this.id = value;
    if (name === 'inert') this.inert = true;
  }

  getAttribute(name: string) {
    return this.attributes.has(name) ? this.attributes.get(name)! : null;
  }

  hasAttribute(name: string) {
    return this.attributes.has(name);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
    if (name === 'inert') this.inert = false;
  }

  appendChild(child: MockNode) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...nodes: MockNode[]) {
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  remove() {
    this.isConnected = false;
    if (this.parentNode) {
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
  }

  addEventListener(type: string, fn: (e?: Record<string, unknown>) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatch(type: string, event: Record<string, unknown> = {}) {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) {
      fn({ target: this, preventDefault() {}, ...event });
    }
  }

  contains(node: MockNode | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  closest(selector: string): MockNode | null {
    if (selector.includes('button') && this.tagName === 'button') return this;
    if (selector.includes('data-base-ui-swipe-ignore') && this.hasAttribute('data-base-ui-swipe-ignore')) {
      return this;
    }
    return this.parentNode ? this.parentNode.closest(selector) : null;
  }

  matches(sel: string) {
    if (sel === ':popover-open') return this.popoverOpen;
    return false;
  }

  showPopover() {
    this.popoverOpen = true;
  }

  hidePopover() {
    this.popoverOpen = false;
  }

  setPointerCapture() {}
  releasePointerCapture() {}
  focus() {}
  getBoundingClientRect() {
    return { height: this.offsetHeight };
  }
}

function createMockEnv() {
  let now = 1000;
  let timerSeq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const observerCallbacks: Array<() => void> = [];
  let modalOpen = false;

  const viewport = new MockNode('div');
  viewport.id = 'toast-viewport';
  viewport.setAttribute('data-slot', 'toast-viewport');

  const body = new MockNode('body');
  body.appendChild(viewport);

  const mockDoc = {
    body,
    activeElement: body,
    getElementById: (id: string) => (id === 'toast-viewport' ? viewport : null),
    createElement: (tag: string) => new MockNode(tag),
    createElementNS: (_ns: string, tag: string) => new MockNode(tag),
    querySelector: (sel: string) => (modalOpen && sel.includes('dialog') ? new MockNode('dialog') : null),
    addEventListener: () => {},
  };

  class FakeMutationObserver {
    cb: () => void;
    constructor(cb: () => void) {
      this.cb = cb;
      observerCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  }

  class FakeHTMLElement {}
  Object.defineProperty(FakeHTMLElement.prototype, 'popover', {
    value: null,
    writable: true,
    configurable: true,
  });

  const engine = createToastEngine({
    document: mockDoc,
    window: {
      HTMLElement: FakeHTMLElement,
      MutationObserver: FakeMutationObserver,
      matchMedia: () => ({ matches: false }),
    },
    viewport,
    now: () => now,
    exitDurationMs: 0,
    requestAnimationFrame: (fn: () => void) => {
      fn();
      return 0;
    },
    setTimeout: (fn: () => void, ms: number) => {
      const id = ++timerSeq;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
  });

  const advance = (ms: number) => {
    const target = now + ms;
    while (true) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, t] of timers.entries()) {
        if (t.at <= target && t.at < nextAt) {
          nextAt = t.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = timers.get(nextId)!;
      timers.delete(nextId);
      now = entry.at;
      entry.fn();
    }
    now = target;
  };

  return {
    engine,
    viewport,
    advance,
    setModalOpen: (open: boolean) => {
      modalOpen = open;
      for (const cb of observerCallbacks) cb();
    },
  };
}

test('offline toast-engine computes Base UI stacking vars, limit=3, data-behind, and inert', () => {
  const { engine, viewport } = createMockEnv();

  engine.show('Pertama', 'success');
  engine.show('Kedua', 'info');
  engine.show('Ketiga', 'warning');
  engine.show('Keempat', 'error');

  const toasts = engine.getToasts();
  assert.equal(toasts.length, 4);
  assert.equal(viewport.getAttribute('data-open'), 'true');
  assert.equal(viewport.style.getPropertyValue('--toast-frontmost-height'), '62px');

  // Newest toast is index 0
  assert.equal(toasts[0].el.style.getPropertyValue('--toast-index'), '0');
  assert.equal(toasts[0].el.style.getPropertyValue('--toast-offset-y'), '0px');
  assert.equal(toasts[0].contentEl.hasAttribute('data-behind'), false);
  assert.equal(toasts[0].el.hasAttribute('data-limited'), false);
  assert.equal(toasts[0].el.getAttribute('role'), 'alertdialog');

  // Index 1 and 2 peek behind frontmost toast
  assert.equal(toasts[1].el.style.getPropertyValue('--toast-index'), '1');
  assert.equal(toasts[1].el.style.getPropertyValue('--toast-offset-y'), '62px');
  assert.equal(toasts[1].contentEl.hasAttribute('data-behind'), true);
  assert.equal(toasts[1].el.hasAttribute('data-limited'), false);
  assert.equal(toasts[2].el.style.getPropertyValue('--toast-index'), '2');
  assert.equal(toasts[2].el.style.getPropertyValue('--toast-offset-y'), '124px');

  // Index 3 exceeds limit=3 -> data-limited + inert
  assert.equal(toasts[3].el.style.getPropertyValue('--toast-index'), '3');
  assert.equal(toasts[3].el.hasAttribute('data-limited'), true);
  assert.equal(toasts[3].el.inert, true);

  // Only error icon gets red error class; others stay monochrome
  const findSvg = (node: MockNode): MockNode | null => {
    if (node.tagName === 'svg') return node;
    for (const c of node.children) {
      const hit = findSvg(c);
      if (hit) return hit;
    }
    return null;
  };
  assert.equal(findSvg(toasts[0].contentEl.children[0])?.getAttribute('class'), 'shadcn-toast-icon--error');
  assert.equal(findSvg(toasts[1].contentEl.children[0])?.getAttribute('class'), null);
  assert.equal(findSvg(toasts[2].contentEl.children[0])?.getAttribute('class'), null);
  assert.equal(findSvg(toasts[3].contentEl.children[0])?.getAttribute('class'), null);
});

test('offline toast-engine expands on hover, pauses auto-dismiss timers, and resumes on leave', () => {
  const { engine, viewport, advance } = createMockEnv();

  engine.show('Transaksi tersimpan', 'success');
  advance(2000);
  assert.equal(engine.getToasts().length, 1);

  viewport.dispatch('pointerenter');
  assert.equal(viewport.hasAttribute('data-expanded'), true);
  assert.equal(engine.getToasts()[0].el.hasAttribute('data-expanded'), true);
  assert.equal(engine.getToasts()[0].contentEl.hasAttribute('data-expanded'), true);

  // Wait past normal 5s timeout while hovered -> must NOT dismiss
  advance(10000);
  assert.equal(engine.getToasts().length, 1);

  viewport.dispatch('pointerleave');
  assert.equal(viewport.hasAttribute('data-expanded'), false);

  // Remaining ~3000ms fires cleanly
  advance(2900);
  assert.equal(engine.getToasts().length, 1);
  advance(200);
  assert.equal(engine.getToasts().length, 0);
});

test('offline toast-engine auto-dismisses warning (6s) and error (7s), keeps loading and durationMs=null persistent', () => {
  const { engine, advance } = createMockEnv();

  const warnId = engine.show('Peringatan stok', 'warning');
  const errId = engine.show('Gagal cetak', 'error');
  const loadingId = engine.show('Menyinkronkan...', 'loading');
  const stickyId = engine.show('Pesan permanen', 'info', { durationMs: null });
  const directId = engine.add({ description: 'Direct shadcn toast', type: 'info' });
  assert.equal(engine.getToasts().length, 5);

  advance(5100);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === directId), false);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === warnId), true);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === errId), true);

  advance(1000);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === warnId), false);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === errId), true);

  advance(1000);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === errId), false);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === loadingId), true);
  assert.equal(engine.getToasts().some((t: { id: string }) => t.id === stickyId), true);
});

test('offline toast-engine opens popover before measuring naturalHeight and clamps extreme heights to 224px', () => {
  const { engine, viewport } = createMockEnv();
  let measuredWhilePopoverOpen = false;
  let tallCardHeight = 148;
  const origAppend = viewport.appendChild.bind(viewport);
  viewport.appendChild = (child: MockNode) => {
    Object.defineProperty(child, 'offsetHeight', {
      get() {
        measuredWhilePopoverOpen = viewport.popoverOpen;
        return tallCardHeight;
      },
      configurable: true,
    });
    return origAppend(child);
  };

  engine.show('Pesan error panjang multi-baris untuk pengujian tinggi alami kartu toast.', 'error', {
    title: 'Sinkronisasi tertunda',
    action: { label: 'Coba Lagi', onClick: () => {} },
  });
  assert.equal(viewport.popoverOpen, true);
  assert.equal(measuredWhilePopoverOpen, true);
  assert.equal(viewport.style.getPropertyValue('--toast-frontmost-height'), '148px');
  const first = engine.getToasts()[0];
  assert.equal(first.el.style.getPropertyValue('--toast-height'), '148px');
  assert.equal(first.contentEl.children[1].className, 'shadcn-toast-main');

  tallCardHeight = 520;
  engine.show('Token ekstrem sangat panjang...', 'error');
  assert.equal(viewport.style.getPropertyValue('--toast-frontmost-height'), '224px');
  assert.equal(engine.getToasts()[0].el.style.getPropertyValue('--toast-height'), '224px');
});

test('offline toast-engine supports swipe right/down dismiss and rubber-bands left/up', () => {
  const { engine } = createMockEnv();

  engine.show('Kartu A', 'info');
  const card = engine.getToasts()[0].el as MockNode;

  // Swipe LEFT -> rubber-band, NOT dismissed
  card.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: 200, clientY: 100 });
  card.dispatch('pointermove', { pointerId: 1, clientX: 40, clientY: 100 });
  const leftDelta = parseFloat(card.style.getPropertyValue('--toast-swipe-movement-x'));
  assert.ok(leftDelta < 0 && leftDelta > -30, `expected damped negative delta, got ${leftDelta}`);
  assert.equal(card.hasAttribute('data-swipe-direction'), false);
  card.dispatch('pointerup', { pointerId: 1, clientX: 40, clientY: 100 });
  assert.equal(engine.getToasts().length, 1);

  // Swipe RIGHT >= 72px -> dismissed
  card.dispatch('pointerdown', { pointerId: 2, button: 0, clientX: 100, clientY: 100 });
  card.dispatch('pointermove', { pointerId: 2, clientX: 240, clientY: 100 });
  assert.equal(card.getAttribute('data-swipe-direction'), 'right');
  card.dispatch('pointerup', { pointerId: 2, clientX: 240, clientY: 100 });
  assert.equal(engine.getToasts().length, 0);

  // Swipe DOWN >= 72px -> dismissed
  engine.show('Kartu B', 'info');
  const cardB = engine.getToasts()[0].el as MockNode;
  cardB.dispatch('pointerdown', { pointerId: 3, button: 0, clientX: 100, clientY: 100 });
  cardB.dispatch('pointermove', { pointerId: 3, clientX: 100, clientY: 200 });
  assert.equal(cardB.getAttribute('data-swipe-direction'), 'down');
  cardB.dispatch('pointerup', { pointerId: 3, clientX: 100, clientY: 200 });
  assert.equal(engine.getToasts().length, 0);
});

test('offline toast-engine transitions promise() in-place and defers during open modals', async () => {
  const { engine, setModalOpen } = createMockEnv();

  let resolvePromise!: (v: { name: string }) => void;
  const p = new Promise<{ name: string }>((resolve) => {
    resolvePromise = resolve;
  });

  const wrapped = engine.promise(p, {
    loading: 'Menyinkronkan…',
    success: (data: { name: string }) => `${data.name} selesai.`,
    error: 'Gagal.',
  });

  assert.equal(engine.getToasts().length, 1);
  assert.equal(engine.getToasts()[0].type, 'loading');
  assert.equal(engine.getToasts()[0].el.getAttribute('data-type'), 'loading');
  const sameId = engine.getToasts()[0].id;

  resolvePromise({ name: 'Katalog' });
  await wrapped;
  assert.equal(engine.getToasts().length, 1);
  assert.equal(engine.getToasts()[0].id, sameId);
  assert.equal(engine.getToasts()[0].type, 'success');
  assert.equal(engine.getToasts()[0].description, 'Katalog selesai.');

  // Modal deferral
  setModalOpen(true);
  engine.show('Saat modal terbuka', 'info');
  assert.equal(engine.getToasts().length, 1);
  assert.equal(engine.getDeferred().length, 1);

  setModalOpen(false);
  assert.equal(engine.getDeferred().length, 0);
  assert.equal(engine.getToasts().length, 2);
});
