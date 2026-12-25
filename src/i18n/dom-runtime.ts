import { needsTranslation, type Translate } from './translate';

/**
 * Shows the page in English by changing text where it stands.
 *
 * Three rules keep React unaware of it:
 *  - only `nodeValue` and attributes are written; no node is added, moved or removed;
 *  - server HTML is left alone until React has committed it, because React compares
 *    the two while hydrating;
 *  - what was written is remembered per node, so our own change is never read back
 *    as new text, and a real update from React always is.
 */

const ATTRIBUTES = [
  'placeholder', 'aria-label', 'title', 'alt', 'aria-description', 'aria-valuetext', 'aria-roledescription', 'label',
] as const;
const SKIPPED = 'script,style,noscript,textarea,[contenteditable="true"],[data-i18n-skip]';
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'CODE', 'EM', 'I', 'MARK', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME']);

/** React's own flags for "not in the document yet" and "still hydrating". */
const UNCOMMITTED = 2 | 4096;
const RETRY_MS = 40;
/** How long after `load` text without a React owner is still assumed to be waiting for one. */
const GRACE_MS = 1_500;
const HYDRATION_LIMIT_MS = 15_000;

interface Fiber { flags?: number; alternate?: Fiber | null; return?: Fiber | null }
interface Written { source: string; shown: string }

/** `none`: React does not own this element. `pending`: it does, but is still comparing it. */
function reactState(element: Element): 'none' | 'pending' | 'ready' {
  let fiber: Fiber | null | undefined;
  for (const key of Object.keys(element)) {
    if (key.startsWith('__reactFiber$')) {
      fiber = (element as unknown as Record<string, Fiber>)[key];
      break;
    }
  }
  if (!fiber) return 'none';
  for (let node: Fiber | null | undefined = fiber; node; node = node.return) {
    if (!node.alternate && ((node.flags ?? 0) & UNCOMMITTED)) return 'pending';
  }
  return 'ready';
}

const WORD_END = /[\p{L}\p{N}%)\]]$/u;
const WORD_START = /^[\p{L}\p{N}$(฿+]/u;

function neighbourText(node: Text, side: 'previousSibling' | 'nextSibling'): string {
  let next: Node | null = node[side];
  while (next && (next.nodeType === Node.COMMENT_NODE || (next.nodeType === Node.TEXT_NODE && !next.nodeValue))) next = next[side];
  if (!next) return '';
  if (next.nodeType === Node.TEXT_NODE) return next.nodeValue ?? '';
  return next instanceof HTMLElement && INLINE.has(next.tagName) ? next.textContent ?? '' : '';
}

export function startDomTranslation(translate: Translate, options: { onFirstPass?: () => void } = {}): () => void {
  const texts = new WeakMap<Text, Written>();
  const attributes = new WeakMap<Element, Map<string, Written>>();
  const waiting = new Set<Node>();
  const startedAt = Date.now();
  let loadedAt = document.readyState === 'complete' ? startedAt : 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const canWrite = (element: Element): boolean => {
    const state = reactState(element);
    if (state === 'ready') return true;
    const now = Date.now();
    if (state === 'pending') return now - startedAt > HYDRATION_LIMIT_MS;
    if (!loadedAt && document.readyState === 'complete') loadedAt = now;
    return loadedAt > 0 && now - loadedAt > GRACE_MS;
  };

  const wait = (node: Node) => {
    waiting.add(node);
    timer ??= setTimeout(retry, RETRY_MS);
  };

  /** Thai needs no space between words; English does, across a `{value}` boundary too. */
  const spaced = (node: Text, source: string, english: string): string => {
    if (!english) return english;
    let result = english;
    if (WORD_START.test(result) && !/^\s/.test(source) && WORD_END.test(neighbourText(node, 'previousSibling'))) result = ` ${result}`;
    if (WORD_END.test(result) && !/\s$/.test(source) && WORD_START.test(neighbourText(node, 'nextSibling'))) result = `${result} `;
    return result;
  };

  const translateText = (node: Text) => {
    const value = node.nodeValue ?? '';
    const written = texts.get(node);
    if (written?.shown === value) return;
    const parent = node.parentElement;
    if (!parent) return;
    const original = parent.getAttribute('data-en');
    if (!needsTranslation(value) || parent.closest(SKIPPED)) return;
    if (!canWrite(parent)) return wait(node);
    // The page can name its own English: a headline's original, a word with two meanings.
    const english = original && parent.firstChild === node ? original : translate(value);
    if (english === value) return;
    // An option with no value submits its text, so pin the value before changing it.
    if (parent instanceof HTMLOptionElement && !parent.hasAttribute('value')) parent.setAttribute('value', parent.value);
    const shown = spaced(node, value, english);
    texts.set(node, { source: value, shown });
    node.nodeValue = shown;
  };

  const translateAttribute = (element: Element, name: string) => {
    const value = element.getAttribute(name);
    if (!value || !needsTranslation(value)) return;
    const own = attributes.get(element);
    if (own?.get(name)?.shown === value) return;
    if (element.closest('[data-i18n-skip]')) return;
    if (!canWrite(element)) return wait(element);
    const shown = translate(value);
    if (shown === value) return;
    const record = own ?? new Map<string, Written>();
    record.set(name, { source: value, shown });
    attributes.set(element, record);
    element.setAttribute(name, shown);
  };

  const visit = (root: Node) => {
    if (root.nodeType === Node.TEXT_NODE) return translateText(root as Text);
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node: Node | null = root; node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) translateText(node as Text);
      else if (node.nodeType === Node.ELEMENT_NODE) {
        for (const name of ATTRIBUTES) translateAttribute(node as Element, name);
      }
    }
  };

  function retry() {
    timer = null;
    const nodes = [...waiting];
    waiting.clear();
    for (const node of nodes) {
      if (!node.isConnected) continue;
      if (node.nodeType === Node.TEXT_NODE) translateText(node as Text);
      else for (const name of ATTRIBUTES) translateAttribute(node as Element, name);
    }
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') translateText(record.target as Text);
      else if (record.type === 'attributes') translateAttribute(record.target as Element, record.attributeName ?? '');
      else record.addedNodes.forEach(visit);
    }
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRIBUTES],
  });
  visit(document.documentElement);
  options.onFirstPass?.();

  const restore = [patchDialogs(translate), patchCanvas(translate)];
  return () => {
    observer.disconnect();
    if (timer) clearTimeout(timer);
    restore.forEach((undo) => undo());
  };
}

function patchDialogs(translate: Translate): () => void {
  const { alert, confirm, prompt } = window;
  window.alert = (message?: unknown) => alert.call(window, translate(String(message ?? '')));
  window.confirm = (message?: string) => confirm.call(window, translate(message ?? ''));
  window.prompt = (message?: string, value?: string) => prompt.call(window, translate(message ?? ''), value);
  return () => Object.assign(window, { alert, confirm, prompt });
}

/** Chart labels are drawn, not elements, so they are translated as they are drawn and measured. */
function patchCanvas(translate: Translate): () => void {
  const canvas = typeof CanvasRenderingContext2D === 'undefined' ? null : CanvasRenderingContext2D.prototype;
  if (!canvas) return () => {};
  const { fillText, strokeText, measureText } = canvas;
  canvas.fillText = function (text, ...rest) { fillText.call(this, translate(String(text)), ...rest); };
  canvas.strokeText = function (text, ...rest) { strokeText.call(this, translate(String(text)), ...rest); };
  canvas.measureText = function (text) { return measureText.call(this, translate(String(text))); };
  return () => Object.assign(canvas, { fillText, strokeText, measureText });
}
