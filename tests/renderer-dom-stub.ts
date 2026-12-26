class DomNode extends EventTarget {
  parentNode: DomNode | null = null;
  children: DomNode[] = [];
  document?: DomDocument;
  attributes = new Map<string, string>();
  shadowRoot?: DomNode;
  declare host?: DomNode;
  data = '';
  textContent = '';
  value = '';
  min = '';
  max = '';
  step = '';
  width = 0;
  height = 0;
  rect = { left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 };
  canvasContext = {
    clears: 0,
    marks: 0,
    ratio: 1,
    globalAlpha: 1,
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    glyphs: [] as { glyph: string; alpha: number }[],
    clearRect() {
      this.clears++;
    },
    fillRect() {
      this.marks++;
    },
    fillText(glyph: string) {
      this.glyphs.push({ glyph, alpha: this.globalAlpha });
    },
    setTransform(ratio: number) {
      this.ratio = ratio;
    },
  };
  checked = false;
  disabled = false;
  draggable = false;
  hidden = false;
  id = '';
  htmlFor = '';
  className = '';
  title = '';
  private readonly styleProperties = new Map<string, string>();
  style = {
    cssText: '',
    background: '',
    opacity: '',
    order: '',
    position: '',
    insetInlineEnd: '',
    inlineSize: '',
    left: '',
    top: '',
    right: '',
    bottom: '',
    transform: '',
    height: '',
    orderPriority: '',
    getPropertyPriority: (name: string): string =>
      name === 'order' ? this.style.orderPriority : '',
    getPropertyValue: (name: string) => this.styleProperties.get(name) ?? '',
    removeProperty: (name: string) => {
      const value = this.styleProperties.get(name) ?? '';
      this.styleProperties.delete(name);
      return value;
    },
    setProperty: (name: string, value: string, priority = '') => {
      this.styleProperties.set(name, value);
      if (name === 'order') {
        this.style.order = value;
        this.style.orderPriority = priority;
      }
    },
  };
  readonly tag: string;
  readonly nodeType: number;

  constructor(tag: string, nodeType = 1) {
    super();
    this.tag = tag;
    this.nodeType = nodeType;
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    const ui = this.attributes.get('data-aether-ui');
    return `<DomNode ${this.tag}${ui ? ` data-aether-ui="${ui}"` : ''}>`;
  }

  get ownerDocument() {
    return this.document;
  }

  get localName() {
    return this.tag;
  }

  get tagName() {
    return this.tag.toUpperCase();
  }

  get parentElement(): DomNode | null {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }

  get firstChild(): DomNode | null {
    return this.children[0] ?? null;
  }

  get lastChild(): DomNode | null {
    return this.children.at(-1) ?? null;
  }

  get firstElementChild(): DomNode | null {
    return this.children.find((child) => child.nodeType === 1) ?? null;
  }

  get previousSibling(): DomNode | null {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) - 1] ?? null;
  }

  get nextSibling(): DomNode | null {
    const siblings = this.parentNode?.children ?? [];
    return this.parentNode ? (siblings[siblings.indexOf(this) + 1] ?? null) : null;
  }

  get childNodes(): DomNode[] {
    return this.children;
  }

  get childElementCount(): number {
    return this.children.filter((node) => node.nodeType === 1).length;
  }

  get isConnected(): boolean {
    return this.nodeType === 9 || (this.parentNode ?? this.host)?.isConnected === true;
  }

  getRootNode(): DomNode {
    return this.parentNode?.getRootNode() ?? this;
  }

  get innerText(): string {
    if (this.nodeType === 8) return '';
    return this.textContent + this.data + this.children.map((node) => node.innerText).join('');
  }

  get activeElement(): DomNode | null {
    return this.document?.activeElement ?? null;
  }

  appendChild(child: DomNode) {
    return this.insertBefore(child, null);
  }

  insertBefore(child: DomNode, reference: DomNode | null) {
    if (reference === child) return child;
    if (reference && reference.parentNode !== this) throw new Error('Reference is not a child');
    child.remove();
    child.parentNode = this;
    const index = reference ? this.children.indexOf(reference) : this.children.length;
    this.children.splice(index, 0, child);
    return child;
  }

  append(...children: DomNode[]) {
    for (const child of children) this.appendChild(child);
  }

  prepend(...children: DomNode[]) {
    for (const child of children.reverse()) this.insertBefore(child, this.children[0] ?? null);
  }

  getBoundingClientRect() {
    return this.rect;
  }

  getContext(kind: string) {
    return this.tag === 'canvas' && kind === '2d' ? this.canvasContext : null;
  }

  replaceChildren(...children: DomNode[]) {
    for (const child of [...this.children]) child.remove();
    this.append(...children);
  }

  cloneNode() {
    const copy = new DomNode(this.tag, this.nodeType);
    for (const [name, value] of this.attributes) copy.setAttribute(name, value);
    return copy;
  }

  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }

  focus() {
    if (!this.document || !this.isConnected || this.document.activeElement === this) return;
    const previous = this.document.activeElement;
    this.document.activeElement = this;
    if (previous?.isConnected) this.document.forwardElementBlur?.(previous);
  }

  contains(other: DomNode | null): boolean {
    return this === other || this.children.some((child) => child.contains(other));
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    if (name === 'class' && this.className) return this.className;
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string) {
    return this.getAttribute(name) !== null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  matches(selectors: string): boolean {
    if (this.nodeType !== 1) return false;
    return selectors.split(', ').some((selector) => {
      const not = selector.match(/:not\(([^)]+)\)$/);
      if (not?.[1] && this.matches(not[1])) return false;
      const main = not ? selector.slice(0, not.index) : selector;
      const tag = main.match(/^[a-z-]+/)?.[0];
      const className = main.match(/^\.([\w-]+)/)?.[1];
      const id = main.match(/^#([\w-]+)/)?.[1];
      if (tag && this.tag !== tag) return false;
      if (className && !this.className.split(' ').includes(className)) return false;
      if (id && this.id !== id && this.getAttribute('id') !== id) return false;
      if (main === ':disabled') return this.disabled;
      if (main === '[hidden]') return this.hidden || this.attributes.has('hidden');
      for (const [, attribute, op, wanted, caseFlag] of main.matchAll(
        /\[([\w-]+)(?:(\*=|\$=|=)['"]([^'"]*)['"]( i)?)?\]/g,
      )) {
        if (!attribute) continue;
        const value = attribute === 'class' ? this.className : this.getAttribute(attribute);
        if (value === null) return false;
        const actual = caseFlag ? value.toLowerCase() : value;
        const expected = caseFlag ? (wanted ?? '').toLowerCase() : (wanted ?? '');
        if (op === '*=' && !actual.includes(expected)) return false;
        if (op === '$=' && !actual.endsWith(expected)) return false;
        if (op === '=' && actual !== expected) return false;
      }
      return true;
    });
  }

  closest(selector: string): DomNode | null {
    if (this.matches(selector)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }

  querySelectorAll(selector: string): DomNode[] {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }

  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }

  change() {
    this.dispatchEvent(new Event('change'));
  }
}

interface Change {
  type: MutationRecordType;
  target: DomNode;
  attributeName?: string;
  addedNodes?: DomNode[];
  removedNodes?: DomNode[];
  oldValue?: string | null;
}

class DomDocument extends EventTarget {
  documentElement = new DomNode('html');
  body = new DomNode('body');
  root = new DomNode('#document', 9);
  activeElement: DomNode | null = this.body;
  hidden = false;
  focused = true;
  forwardElementBlur?: (target: DomNode) => void;

  hasFocus() {
    return this.focused;
  }

  readonly shadow: boolean;
  readonly nativeDialog: boolean;

  constructor(shadow: boolean, nativeDialog: boolean) {
    super();
    this.shadow = shadow;
    this.nativeDialog = nativeDialog;
    this.body.document = this;
    this.root.append(this.documentElement);
    this.documentElement.append(this.body);
  }

  getElementById(id: string) {
    return this.root.querySelector(`#${id}`);
  }

  querySelector(selector: string) {
    return this.root.querySelector(selector);
  }

  querySelectorAll(selector: string) {
    return this.root.querySelectorAll(selector);
  }

  createTreeWalker(root: DomNode) {
    const nodes = root.querySelectorAll('*').values();
    return { nextNode: () => nodes.next().value ?? null };
  }

  createElement(tag: string) {
    const node = new DomNode(tag);
    node.document = this;
    if (this.shadow) {
      Object.assign(node, {
        attachShadow: () => {
          const root = new DomNode('#shadow', 11);
          root.document = this;
          root.host = node;
          node.shadowRoot = root;
          return root;
        },
      });
    }
    if (this.nativeDialog && tag === 'dialog') {
      Object.assign(node, {
        get open() {
          return node.getAttribute('open') !== null;
        },
        showModal() {
          Object.assign(node, { open: true });
          node.setAttribute('open', '');
        },
        close() {
          Object.assign(node, { open: false });
          node.removeAttribute('open');
        },
      });
    }
    return node;
  }

  createElementNS(_namespace: string, tag: string) {
    return this.createElement(tag);
  }

  createComment(data: string) {
    const comment = new DomNode('#comment', 8);
    comment.data = data;
    return comment;
  }

  createTextNode(data: string) {
    const text = new DomNode('#text', 3);
    text.data = data;
    return text;
  }
}

export function rendererDom({
  frames = true,
  shadow = true,
  nativeDialog = true,
  platform = 'MacIntel',
  captureElementBlur = false,
} = {}) {
  const doc = new DomDocument(shadow, nativeDialog);
  const queue = new Map<number, FrameRequestCallback>();
  const observers: Observer[] = [];
  const resizeObservers: ResizeObserverStub[] = [];
  const motion = Object.assign(new EventTarget(), { matches: false });
  let now = 0;

  class ResizeObserverStub {
    target: Node | null = null;
    readonly callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
      resizeObservers.push(this);
    }
    observe(target: Node) {
      this.target = target;
    }
    disconnect() {
      this.target = null;
    }
  }
  let nextFrame = 0;

  class Observer {
    active = false;
    options?: MutationObserverInit;
    readonly targets = new Set<Node>();
    pending: MutationRecord[] = [];
    readonly callback: (records: MutationRecord[]) => void;
    constructor(callback: (records: MutationRecord[]) => void) {
      this.callback = callback;
      observers.push(this);
    }
    observe(target: Node, options: MutationObserverInit) {
      this.targets.add(target);
      this.active = true;
      this.options = options;
    }
    disconnect() {
      this.targets.clear();
      this.active = false;
      this.pending = [];
    }
    takeRecords() {
      const pending = this.pending;
      this.pending = [];
      return pending;
    }
    add(change: Change) {
      const { type, attributeName } = change;
      if (!this.active || !this.options?.[type]) return;
      if (attributeName && !this.options.attributeFilter?.includes(attributeName)) return;
      this.pending.push({
        addedNodes: [],
        removedNodes: [],
        attributeName: null,
        ...change,
      } as unknown as MutationRecord);
    }
    deliver() {
      if (this.pending.length) this.callback(this.takeRecords());
    }
  }

  let location: URL | undefined;
  const setUrl = (_data: unknown, _unused: string, url?: string | URL | null) => {
    if (url != null) location = new URL(url, location ?? 'https://app.local/');
  };
  const window = Object.assign(new EventTarget(), {
    history: { pushState: setUrl, replaceState: setUrl },
    MutationObserver: Observer,
    ResizeObserver: ResizeObserverStub,
    matchMedia: () => motion,
    devicePixelRatio: 3,
    innerWidth: 1200,
    innerHeight: 800,
    performance: { now: () => now },
    navigator: { platform },
    ...(frames
      ? {
          requestAnimationFrame(callback: FrameRequestCallback) {
            queue.set(++nextFrame, callback);
            return nextFrame;
          },
          cancelAnimationFrame(id: number) {
            queue.delete(id);
          },
        }
      : {}),
  });
  Object.defineProperty(window, 'location', { get: () => location });
  Object.assign(doc, { defaultView: window });
  if (captureElementBlur) {
    // Node's EventTarget has no DOM ancestry. Relay non-bubbling element blur to window capture.
    const capture = new EventTarget();
    const add = window.addEventListener.bind(window);
    Object.assign(window, {
      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        add(type, listener, options);
        if (type === 'blur' && (options === true || (options && options.capture))) {
          capture.addEventListener(type, listener, options);
        }
      },
    });
    doc.forwardElementBlur = (target) => {
      const event = new Event('blur');
      Object.defineProperties(event, {
        target: { value: target },
        currentTarget: { value: window },
        eventPhase: { value: Event.CAPTURING_PHASE },
      });
      capture.dispatchEvent(event);
    };
  }

  return {
    document: doc as unknown as Document,
    doc,
    window,
    observers,
    resizeObservers,
    frames: queue,
    flushFrame(timestamp = 0) {
      now = timestamp;
      const batch = [...queue.values()];
      queue.clear();
      for (const callback of batch) callback(now);
    },
    setTime(timestamp: number) {
      now = timestamp;
    },
    pointer(target: DomNode, type: 'pointermove' | 'pointerdown', clientX = 100, clientY = 110) {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        clientX,
        clientY,
      });
      // Node's EventTarget has no DOM ancestry, so forward the event with its original target.
      Object.defineProperty(event, 'target', { value: target });
      for (let node: DomNode | null = target; node && !event.cancelBubble; node = node.parentNode) {
        node.dispatchEvent(event);
      }
      if (!event.cancelBubble) doc.dispatchEvent(event);
      return event;
    },
    setHidden(hidden: boolean) {
      doc.hidden = hidden;
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    setFocus(focused: boolean) {
      doc.focused = focused;
      window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
    },
    setReducedMotion(matches: boolean) {
      motion.matches = matches;
      motion.dispatchEvent(new Event('change'));
    },
    mutation(change: Change) {
      for (const observer of observers) observer.add(change);
    },
    deliver() {
      for (const observer of observers) observer.deliver();
    },
    key(init: Partial<KeyboardEvent>) {
      const event = Object.assign(new Event('keydown', { cancelable: true }), init);
      doc.dispatchEvent(event);
      return event;
    },
  };
}
