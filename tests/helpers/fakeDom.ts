/**
 * The smallest DOM `react-dom/client` renders into — enough for a LIVE React
 * tree in this node-only suite (no jsdom / happy-dom in the repo), so a test
 * can mount a real component, drive a store it subscribes to, and count its
 * renders. It models what React's host config touches for plain elements
 * (create / insert / remove nodes, attributes, `style`, text, the root's
 * event delegation) and nothing else: no layout (the page alone has a size,
 * a phone's), no events, no selectors.
 *
 * `installFakeDom()` puts `window` / `document` on `globalThis` and returns
 * the uninstall. Import `react-dom/client` only AFTER installing: it detects
 * the DOM at module load.
 */

const HTML_NS = 'http://www.w3.org/1999/xhtml';

export class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];

  /** The parent when it is an element (the root's parent is the document). */
  get parentElement(): FakeElement | null {
    return this.parentNode instanceof FakeElement ? this.parentNode : null;
  }

  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
    readonly ownerDocument: FakeDocument | null,
  ) {}

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): FakeNode | null {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get previousSibling(): FakeNode | null {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) - 1] ?? null;
  }

  appendChild<T extends FakeNode>(child: T): T {
    child.parentNode?.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }

  insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
    if (before === null) return this.appendChild(child);
    child.parentNode?.removeChild(child);
    this.childNodes.splice(this.childNodes.indexOf(before), 0, child);
    child.parentNode = this;
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const at = this.childNodes.indexOf(child);
    if (at >= 0) this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }

  contains(other: FakeNode | null): boolean {
    for (let n = other; n !== null; n = n.parentNode) if (n === this) return true;
    return false;
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(text: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (text !== '' && this.ownerDocument !== null) {
      this.appendChild(this.ownerDocument.createTextNode(text));
    }
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}

export class FakeText extends FakeNode {
  constructor(
    public nodeValue: string,
    doc: FakeDocument,
  ) {
    super(3, '#text', doc);
  }

  get data(): string {
    return this.nodeValue;
  }

  override get textContent(): string {
    return this.nodeValue;
  }

  override set textContent(text: string) {
    this.nodeValue = text;
  }
}

/** `element.style`: named properties plus the custom-property API. */
export class FakeStyle {
  [name: string]: unknown;
  readonly custom = new Map<string, string>();

  setProperty(name: string, value: string): void {
    this.custom.set(name, value);
  }

  removeProperty(name: string): string {
    const old = this.custom.get(name) ?? '';
    this.custom.delete(name);
    return old;
  }

  getPropertyValue(name: string): string {
    return this.custom.get(name) ?? '';
  }
}

export class FakeElement extends FakeNode {
  readonly namespaceURI = HTML_NS;
  readonly attributes = new Map<string, string>();
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};

  constructor(tag: string, doc: FakeDocument) {
    super(1, tag.toUpperCase(), doc);
  }

  get tagName(): string {
    return this.nodeName;
  }

  get localName(): string {
    return this.nodeName.toLowerCase();
  }

  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  /** The reflected boolean `hidden` (React writes the attribute, the frame writer the property). */
  get hidden(): boolean {
    return this.attributes.has('hidden');
  }

  set hidden(on: boolean) {
    if (on) this.attributes.set('hidden', '');
    else this.attributes.delete('hidden');
  }

  focus(): void {}
  blur(): void {}

  /** How it was asked into view, each time (no layout: only that it was asked). */
  readonly scrolled: unknown[] = [];

  scrollIntoView(options?: unknown): void {
    this.scrolled.push(options);
  }

  /** By class or by tag, one or a list of them (`.k-page, dialog`). */
  closest(selector: string): FakeElement | null {
    const wanted = selector.split(',').map((one) => one.trim());
    const odd = wanted.find((one) => !/^\.?[\w-]+$/.test(one));
    if (odd !== undefined) throw new Error(`fake DOM: no support for "${odd}"`);
    const classes = (this.getAttribute('class') ?? '').split(' ');
    const matches = wanted.some((one) =>
      one.startsWith('.') ? classes.includes(one.slice(1)) : this.localName === one,
    );
    return matches ? this : (this.parentElement?.closest(selector) ?? null);
  }

  /** Where the caret was last put in a field (no layout, no typing: only that it was asked). */
  selection: { start: number; end: number } | null = null;

  setSelectionRange(start: number, end: number): void {
    this.selection = { start, end };
  }

  /** Depth-first, the element itself included. */
  *walk(): Generator<FakeElement> {
    yield this;
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) yield* child.walk();
    }
  }

  /** By attribute only (`[data-line]`): what the map's layer looks its paths up with. */
  querySelectorAll(selector: string): FakeElement[] {
    const name = /^\[([\w-]+)\]$/.exec(selector)?.[1];
    if (name === undefined) throw new Error(`fake DOM: no support for "${selector}"`);
    return [...this.walk()].filter((el) => el !== this && el.hasAttribute(name));
  }

  /** By tag only (`button`): how the app finds the control inside a kit wrapper. */
  querySelector(selector: string): FakeElement | null {
    if (!/^[\w-]+$/.test(selector)) throw new Error(`fake DOM: no support for "${selector}"`);
    return [...this.walk()].find((el) => el !== this && el.localName === selector) ?? null;
  }

  /** The first descendant (or self) whose `class` attribute holds `name`. */
  byClass(name: string): FakeElement | null {
    for (const el of this.walk()) {
      if ((el.getAttribute('class') ?? '').split(' ').includes(name)) return el;
    }
    return null;
  }
}

/** An `<option>`: its value is its attribute; React marks the chosen one `selected`. */
class FakeOptionElement extends FakeElement {
  selected = false;

  get value(): string {
    return this.getAttribute('value') ?? this.textContent;
  }
}

/** A `<select>`: what React reads and writes is its options. */
class FakeSelectElement extends FakeElement {
  get options(): FakeOptionElement[] {
    return [...this.walk()].filter((el) => el instanceof FakeOptionElement);
  }

  /** The chosen option's value ('' when there is none). */
  get value(): string {
    return this.options.findLast((option) => option.selected)?.value ?? '';
  }
}

export class FakeDocument extends FakeNode {
  readonly documentElement: FakeElement;
  readonly body: FakeElement;
  activeElement: FakeElement | null = null;
  defaultView: unknown = null;

  constructor() {
    super(9, '#document', null);
    this.documentElement = new FakeElement('html', this);
    Object.assign(this.documentElement, { clientWidth: 390, clientHeight: 844 });
    this.body = new FakeElement('body', this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeElement {
    if (tag === 'select') return new FakeSelectElement(tag, this);
    if (tag === 'option') return new FakeOptionElement(tag, this);
    return new FakeElement(tag, this);
  }

  createElementNS(_ns: string, tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text, this);
  }
}

/** `window.HTMLIFrameElement` (nothing here is ever one). */
class FakeIFrameElement extends FakeElement {}

/** Installs `window` / `document` (and React's act flag); returns the uninstall. */
export function installFakeDom(): { document: FakeDocument; uninstall: () => void } {
  const g = globalThis as Record<string, unknown>;
  const saved = new Map(
    ['window', 'document', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'].map(
      (k) => [k, g[k]] as const,
    ),
  );
  const document = new FakeDocument();
  const window: Record<string, unknown> = {
    document,
    event: undefined,
    // Not a top-level frame: React DOM skips its DevTools banner (which reads `navigator`).
    top: null,
    // React walks iframes looking for the focused element (getActiveElementDeep).
    HTMLIFrameElement: FakeIFrameElement,
    addEventListener(): void {},
    removeEventListener(): void {},
  };
  window.self = window;
  document.defaultView = window;
  g.window = window;
  g.document = document;
  g.getComputedStyle = () => ({ fontSize: '16px' });
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return {
    document,
    uninstall() {
      for (const [k, v] of saved) {
        if (v === undefined) Reflect.deleteProperty(g, k);
        else g[k] = v;
      }
    },
  };
}

/**
 * The props React DOM attached to a host element it created (its internal
 * `__reactProps$<id>` key) — how a fake-DOM test reaches an element's
 * handlers (`onClick`, `onKeyDownCapture`, …) without an event system.
 */
export function reactProps(el: FakeElement): Record<string, unknown> {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  if (key === undefined) throw new Error(`no React props on <${el.localName}>`);
  return (el as unknown as Record<string, Record<string, unknown>>)[key] ?? {};
}

/** A listener a component installed, as `recordListeners` saw it. */
export interface RecordedListener {
  type: string;
  listener: (event: unknown) => void;
  /** Registered for the capture phase (`true` or `{ capture: true }`). */
  capture: boolean;
}

/** The capture flag of an add/removeEventListener `options`, as the DOM reads it. */
function captureOf(options: unknown): boolean {
  return (
    options === true ||
    (typeof options === 'object' &&
      options !== null &&
      (options as { capture?: unknown }).capture === true)
  );
}

/**
 * Makes `target.addEventListener` / `removeEventListener` record instead of
 * ignoring (the fake DOM no-ops them), so a test can fire a component's
 * listener by hand. Like the DOM, only the same type, function AND capture
 * flag removes one. Returns the live list.
 */
export function recordListeners(target: object): RecordedListener[] {
  const listeners: RecordedListener[] = [];
  Object.assign(target, {
    addEventListener(type: string, listener: (event: unknown) => void, options?: unknown): void {
      listeners.push({ type, listener, capture: captureOf(options) });
    },
    removeEventListener(type: string, listener: (event: unknown) => void, options?: unknown): void {
      const capture = captureOf(options);
      const at = listeners.findIndex(
        (l) => l.type === type && l.listener === listener && l.capture === capture,
      );
      if (at >= 0) listeners.splice(at, 1);
    },
  });
  return listeners;
}

/** `recordListeners` on the fake document. */
export function recordDocumentListeners(document: FakeDocument): RecordedListener[] {
  return recordListeners(document);
}

/** Fires every recorded listener of `type`, in registration order, with `event`. */
export function fireListeners(
  listeners: readonly RecordedListener[],
  type: string,
  event: object = {},
): void {
  for (const l of listeners.filter((x) => x.type === type)) l.listener({ type, ...event });
}
