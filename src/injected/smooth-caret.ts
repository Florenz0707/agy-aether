import {
  computeCaretComet,
  FIRST_FRAME_LEAD_SECONDS,
  isDualCaretSettled,
  restDualCaret,
  stepDualCaret,
  type CaretPose,
  type DualCaretSpring,
} from '../shared/caret-physics.ts';
import type { AetherConfig } from '../shared/config.ts';
import type { RendererModule, RendererState } from './index.ts';

type CaretEffects = Pick<
  AetherConfig['effects'],
  | 'smoothCaret'
  | 'smoothCaretWidth'
  | 'smoothCaretDamping'
  | 'smoothCaretTrail'
  | 'smoothCaretColor'
>;

type Bounds = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

const targetAttr = 'data-aether-smooth-caret-target';
const previewAttr = 'data-aether-smooth-caret-preview';
const composerSelector = [
  '[data-testid="agent-input-box"]',
  '.surface-composer-card',
  '[data-testid="composer-card"]',
  '[data-testid="composer-container"]',
  '[data-testid="composer"]',
].join(', ');
const composerControl = 'button, [role="button"], [role="combobox"], input, select, a[href]';
const defaultColor = 'var(--aether-ui-accent, light-dark(#6482f6, #9ab7ff))';
const svgNamespace = 'http://www.w3.org/2000/svg';
let nextTrailId = 0;
const hideCaret = `[${targetAttr}] { caret-color: transparent !important; }`;
const caretCss = `
@layer theme { ${hideCaret} }
${hideCaret}
[data-aether-ui="smooth-caret-clip"] {
  position: fixed; z-index: 9995; pointer-events: none; overflow: hidden;
  contain: strict;
}
[data-aether-ui="smooth-caret-clip"][data-positioned="relative"] { position: absolute; }
[data-aether-ui="smooth-caret"], [data-aether-ui="smooth-caret-trail"] {
  position: absolute; left: 0; top: 0; pointer-events: none;
}
[data-aether-ui="smooth-caret"] {
  border-radius: 999px; background: currentColor;
  box-shadow: 0 0 6.5px color-mix(in srgb, currentColor 54%, transparent),
    0 0 14px color-mix(in srgb, currentColor 24%, transparent);
}
[data-aether-ui="smooth-caret-trail"] {
  width: 100%; height: 100%; overflow: visible;
}
[data-aether-ui="smooth-caret"][data-settled] {
  animation: aether-smooth-caret-breathe 1.1s ease-in-out 500ms infinite;
}
@keyframes aether-smooth-caret-breathe { 0%, 100% { opacity: 1; } 50% { opacity: .08; } }
@media (forced-colors: active) {
  [data-aether-ui="smooth-caret"] { background: CanvasText; box-shadow: none; forced-color-adjust: none; }
  [data-aether-ui="smooth-caret-trail"] { display: none; }
}
`;

const mirrorProperties = [
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-stretch',
  'font-variant',
  'font-feature-settings',
  'font-variation-settings',
  'font-kerning',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-indent',
  'text-align',
  'text-transform',
  'text-rendering',
  'direction',
  'tab-size',
  'word-break',
  'overflow-wrap',
  'white-space',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
] as const;

function mark<T extends Element>(node: T, name: string): T {
  node.setAttribute('data-aether-ui', name);
  return node;
}

function isTextarea(element: HTMLElement): element is HTMLTextAreaElement {
  return element.localName === 'textarea';
}

function findEditor(active: Element | null): HTMLElement | null {
  if (
    !active ||
    active.closest('.monaco-editor, .xterm, [inert], [aria-readonly="true"], [hidden]')
  )
    return null;
  const editor = active.closest<HTMLElement>(
    'textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
  );
  if (!editor) return null;
  if (isTextarea(editor) && (editor.readOnly || editor.disabled)) return null;
  if (editor.closest(composerSelector)) return editor;
  if (isTextarea(editor) && editor.parentElement?.matches('[data-aether-ui="edit-inline"]'))
    return editor;
  return null;
}

function eventElements(event: Event) {
  const path = event.composedPath?.();
  const elements = path?.filter((node): node is Element => (node as Node).nodeType === 1);
  if (elements?.length) return elements;
  const target = event.target as Node | null;
  const element = target?.nodeType === 1 ? (target as Element) : target?.parentElement;
  return element ? [element] : [];
}

function clientBounds(element: Element): Bounds {
  const rect = element.getBoundingClientRect();
  const left = rect.left + element.clientLeft;
  const top = rect.top + element.clientTop;
  return { left, top, right: left + element.clientWidth, bottom: top + element.clientHeight };
}

function visibleBounds(win: Window, field: HTMLElement, box: Bounds): Bounds {
  const clip = {
    left: Math.max(0, box.left),
    top: Math.max(0, box.top),
    right: Math.min(win.innerWidth, box.right),
    bottom: Math.min(win.innerHeight, box.bottom),
  };
  function parentOf(element: Element): Element | null {
    const root = element.getRootNode();
    return element.parentElement ?? ('host' in root ? (root as ShadowRoot).host : null);
  }
  for (let parent = parentOf(field); parent; parent = parentOf(parent)) {
    const { overflowX, overflowY } = win.getComputedStyle(parent);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const bounds = clientBounds(parent);
    if (overflowX !== 'visible') {
      clip.left = Math.max(clip.left, bounds.left);
      clip.right = Math.min(clip.right, bounds.right);
    }
    if (overflowY !== 'visible') {
      clip.top = Math.max(clip.top, bounds.top);
      clip.bottom = Math.min(clip.bottom, bounds.bottom);
    }
  }
  return clip;
}

function rangeRect(range: Range): DOMRect | undefined {
  const line = Array.from(range.getClientRects()).find((rect) => rect.height > 0);
  if (line) return line;
  const box = range.getBoundingClientRect();
  return box.height > 0 ? box : undefined;
}

function pixels(value: string): number {
  return Number.parseFloat(value) || 0;
}

function linePose(
  left: number,
  top: number,
  measuredHeight: number,
  style: CSSStyleDeclaration,
  lineHeight = pixels(style.lineHeight),
): CaretPose {
  const fontSize = pixels(style.fontSize);
  const height =
    lineHeight > 0 && fontSize > 0
      ? Math.round(Math.min(lineHeight * 0.88, Math.max(fontSize * 1.24, 15)))
      : lineHeight || measuredHeight;
  return { x: left, y: top + (measuredHeight - height) / 2, height };
}

function editablePose(
  doc: Document,
  win: Window,
  field: HTMLElement,
  style: CSSStyleDeclaration,
): CaretPose | undefined {
  const selection = doc.getSelection();
  if (!selection?.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  const { startContainer: node, startOffset: offset } = range;
  if (!field.contains(node) || node.parentElement?.closest('[contenteditable="false"]')) return;

  const rect = rangeRect(range);
  if (rect) return linePose(rect.left, rect.top, rect.height, style);
  const text = node.nodeType === 3 ? node.textContent : null;
  const trailingNewline = Boolean(text?.endsWith('\n') && offset === text.length);
  let previousLine: DOMRect | undefined;
  if (text?.length) {
    const probe = range.cloneRange();
    const atStart = offset === 0;
    probe.setStart(node, atStart ? 0 : offset - 1);
    probe.setEnd(node, atStart ? 1 : offset);
    const neighbor = rangeRect(probe);
    if (trailingNewline) {
      previousLine = neighbor;
      if (!previousLine && offset > 1) {
        probe.setStart(node, offset - 2);
        probe.setEnd(node, offset - 1);
        previousLine = rangeRect(probe);
      }
    } else if (neighbor) {
      const pose = linePose(neighbor.left, neighbor.top, neighbor.height, style);
      if (atStart === (style.direction === 'rtl')) pose.x = neighbor.right;
      return pose;
    }
  }

  // Use the empty line's existing block or <br> box without inserting a marker.
  const after = node.childNodes[offset] as Element | undefined;
  const before = node.childNodes[offset - 1] as Element | undefined;
  const anchor =
    after?.localName === 'br' ? after : before?.localName === 'br' ? before : undefined;
  const height = pixels(style.lineHeight) || pixels(style.fontSize) * 1.2 || 16;
  const line = anchor?.getBoundingClientRect();
  if (line?.height && anchor === after) return linePose(line.left, line.top, line.height, style);
  const block = node.nodeType === 1 ? (node as HTMLElement) : (node.parentElement ?? field);
  const box = block.getBoundingClientRect();
  const blockStyle = win.getComputedStyle(block);
  const left = box.left + block.clientLeft + pixels(blockStyle.paddingLeft);
  const right =
    box.right -
    (block.offsetWidth - block.clientWidth - block.clientLeft) -
    pixels(blockStyle.paddingRight);
  let x = blockStyle.direction === 'rtl' ? right : left;
  if (blockStyle.textAlign === 'center') x = (left + right) / 2;
  if (blockStyle.textAlign === 'left') x = left;
  if (blockStyle.textAlign === 'right') x = right;
  if (line?.height) return linePose(x, line.top + height, line.height, style);
  if (previousLine)
    return linePose(x - field.scrollLeft, previousLine.top + height, previousLine.height, style);
  const top = box.top + block.clientTop + pixels(blockStyle.paddingTop) - field.scrollTop;
  const row = trailingNewline ? (text?.split('\n').length ?? 1) - 1 : 0;
  return linePose(x - field.scrollLeft, top + row * height, height, style);
}

function createTextareaMirror(doc: Document, parent: HTMLElement) {
  const element = mark(doc.createElement('div'), 'smooth-caret-mirror');
  element.setAttribute('aria-hidden', 'true');
  element.style.cssText =
    'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;border:0;margin:0;';
  const text = doc.createTextNode('');
  const ruler = mark(doc.createElement('span'), 'smooth-caret-mirror-ruler');
  ruler.style.cssText = 'position:absolute;block-size:1lh;inline-size:0;';
  element.append(text, ruler);
  parent.append(element);
  const range = doc.createRange();
  return {
    element,
    measure(field: HTMLTextAreaElement, style: CSSStyleDeclaration, box: Bounds) {
      for (const property of mirrorProperties) {
        const value = style.getPropertyValue(property);
        if (element.style.getPropertyValue(property) !== value)
          element.style.setProperty(property, value);
      }
      element.style.width = `${field.clientWidth}px`;
      if (field.wrap === 'off') element.style.whiteSpace = 'pre';
      // A trailing zero-width character gives empty and final blank lines a line box.
      const value = `${field.value}\u200b`;
      if (text.data !== value) text.data = value;
      range.setStart(text, field.selectionStart);
      range.collapse(true);
      const rect = rangeRect(range);
      if (!rect) return;
      const lineHeight = ruler.getBoundingClientRect().height || pixels(style.lineHeight);
      const pose = linePose(rect.left, rect.top, rect.height, style, lineHeight);
      const origin = element.getBoundingClientRect();
      pose.x += box.left - origin.left - field.scrollLeft;
      pose.y += box.top - origin.top - field.scrollTop;
      return pose;
    },
  };
}

function createTrail(doc: Document, id: number) {
  function svgNode<K extends keyof SVGElementTagNameMap>(tag: K, name: string) {
    return mark(doc.createElementNS(svgNamespace, tag), name);
  }

  const element = svgNode('svg', 'smooth-caret-trail');
  const defs = svgNode('defs', 'smooth-caret-trail-defs');
  const gradient = svgNode('linearGradient', 'smooth-caret-trail-gradient');
  gradient.id = `aether-caret-gradient-${id}`;
  gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
  const stops = [
    ['0%', 1],
    ['42%', 0.42],
    ['76%', 0.11],
    ['100%', 0],
  ] as const;
  const gradientStops = stops.map(([offset, ratio]) => {
    const stop = svgNode('stop', 'smooth-caret-trail-stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', 'currentColor');
    gradient.append(stop);
    return { stop, ratio };
  });
  const filter = svgNode('filter', 'smooth-caret-trail-filter');
  filter.id = `aether-caret-blur-${id}`;
  // User-space bounds also work for a trail whose hull is only a few pixels wide.
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  const blur = svgNode('feGaussianBlur', 'smooth-caret-trail-blur');
  blur.setAttribute('stdDeviation', '2.6');
  filter.append(blur);
  defs.append(gradient, filter);

  const glow = svgNode('polygon', 'smooth-caret-trail-glow');
  const core = svgNode('polygon', 'smooth-caret-trail-core');
  for (const polygon of [glow, core]) polygon.setAttribute('fill', `url(#${gradient.id})`);
  glow.setAttribute('filter', `url(#${filter.id})`);
  glow.setAttribute('opacity', '0.31');
  element.append(defs, glow, core);

  return {
    element,
    paint(color: string, clip: Bounds, comet?: ReturnType<typeof computeCaretComet>) {
      element.style.display = comet?.visible ? '' : 'none';
      if (!comet?.visible) return;
      element.style.color = color;
      filter.setAttribute('width', String(clip.right - clip.left + 20));
      filter.setAttribute('height', String(clip.bottom - clip.top + 20));
      filter.setAttribute('x', '-10');
      filter.setAttribute('y', '-10');
      for (const axis of ['x1', 'y1', 'x2', 'y2'] as const)
        gradient.setAttribute(axis, String(comet[axis]));
      for (const { stop, ratio } of gradientStops)
        stop.setAttribute('stop-opacity', String(comet.opacity * ratio));
      for (const polygon of [glow, core]) polygon.setAttribute('points', comet.points);
    },
  };
}

export function createSmoothCaretController(
  doc: Document,
  preview?: { field: HTMLTextAreaElement; root: ShadowRoot | HTMLElement },
) {
  const trailId = ++nextTrailId;
  const win = doc.defaultView;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  let settings: CaretEffects | undefined;
  let lifecycle: AbortController | undefined;
  let interaction: AbortController | undefined;
  let observer: ResizeObserver | undefined;
  let mutations: MutationObserver | undefined;
  let focused = false;
  let field: HTMLElement | null = null;
  let outsidePointer = false;
  const pointerDownEvents = new WeakSet<Event>();
  let snapUntil = 0;
  let composing: 'event' | 'input' | undefined;
  let frame: number | undefined;
  let lastTime = 0;
  let spring: DualCaretSpring | undefined;
  let target: CaretPose | undefined;
  let geometry: { box: Bounds; clip: Bounds; color: string } | undefined;
  let mirror: ReturnType<typeof createTextareaMirror> | undefined;
  let layer: HTMLElement | undefined;
  let caret: HTMLElement | undefined;
  let trail: ReturnType<typeof createTrail> | undefined;
  let sheet: HTMLStyleElement | undefined;

  function stopFrame() {
    if (frame !== undefined) win?.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function clearVisual(keepPose = false) {
    stopFrame();
    field?.removeAttribute(targetAttr);
    layer?.remove();
    sheet?.remove();
    mirror?.element.remove();
    layer = caret = trail = sheet = mirror = geometry = target = undefined;
    if (!keepPose) spring = undefined;
  }

  function clearField() {
    clearVisual();
    observer?.disconnect();
    mutations?.disconnect();
    observer = mutations = undefined;
    field = null;
    composing = undefined;
    snapUntil = 0;
  }

  function activeEditor() {
    if (!preview) return findEditor(doc.activeElement);
    const { field, root } = preview;
    const active = 'activeElement' in root ? root.activeElement : doc.activeElement;
    return field.isConnected && active === field && field.hasAttribute(previewAttr) ? field : null;
  }

  function paint(settled: boolean) {
    if (!field || !caret || !geometry || !spring || !settings) return;
    const { box, clip, color } = geometry;
    const width = settings.smoothCaretWidth;
    const { scrollLeft, scrollTop } = field;
    function clipPose(position: CaretPose): CaretPose {
      const viewportX = box.left + position.x - scrollLeft;
      const x =
        (viewportX <= box.right ? Math.min(viewportX, box.right - width) : viewportX) - clip.left;
      return { x, y: box.top - clip.top + position.y - scrollTop, height: position.height };
    }
    const head = clipPose(spring.head.position);
    caret.style.color = color;
    caret.style.width = `${width}px`;
    caret.style.height = `${head.height}px`;
    caret.style.transform = `translate(${head.x}px, ${head.y}px)`;
    if (settled && !caret.hasAttribute('data-settled')) caret.setAttribute('data-settled', '');
    if (!settled) caret.removeAttribute('data-settled');
    trail?.paint(
      color,
      clip,
      settled ? undefined : computeCaretComet(head, clipPose(spring.tail.position), width),
    );
  }

  function animate(time: number) {
    if (!win || !spring || !target || !settings || !field?.isConnected) {
      clearField();
      return;
    }
    spring = stepDualCaret(spring, target, (time - lastTime) / 1000, settings.smoothCaretDamping);
    lastTime = time;
    if (isDualCaretSettled(spring, target)) {
      stopFrame();
      spring = restDualCaret(target);
      paint(true);
    } else {
      paint(false);
      frame = win.requestAnimationFrame(animate);
    }
  }

  function refresh() {
    if (!win || !interaction || !settings) return;
    if (!doc.hasFocus()) {
      clearField();
      return;
    }
    const active = activeEditor();
    if (active !== field) clearField();
    if (outsidePointer || !active) return;
    if (!field) {
      field = active;
      snapUntil = win.performance.now() + 120;
      observer = win.ResizeObserver && new win.ResizeObserver(refresh);
      observer?.observe(active);
      if (win.MutationObserver) {
        mutations = new win.MutationObserver((records) => {
          if (!active.isConnected || records.some(({ target }) => active.contains(target)))
            refresh();
        });
        mutations.observe(doc.documentElement, { childList: true, subtree: true });
        if (preview) mutations.observe(preview.root, { childList: true, subtree: true });
        if (!isTextarea(active))
          mutations.observe(active, { childList: true, characterData: true, subtree: true });
      }
    }
    if (!field || composing) return;
    const textarea = isTextarea(field) ? field : null;
    if (textarea && textarea.selectionStart !== textarea.selectionEnd) {
      clearVisual();
      return;
    }

    const box = clientBounds(field);
    const scope = preview?.root;
    const clip = visibleBounds(win, field, box);
    if (clip.right <= clip.left || clip.bottom <= clip.top) {
      clearVisual();
      return;
    }

    const parent = preview?.field.parentElement ?? doc.body;
    if (!parent) return;
    const style = win.getComputedStyle(field);
    if (textarea && !mirror) mirror = createTextareaMirror(doc, parent);
    const pose = textarea
      ? mirror?.measure(textarea, style, box)
      : editablePose(doc, win, field, style);
    if (!pose) {
      clearVisual();
      return;
    }
    const next = {
      x: Math.max(0, pose.x - box.left + field.scrollLeft),
      y: pose.y - box.top + field.scrollTop,
      height: pose.height,
    };

    if (!layer) {
      sheet = mark(doc.createElement('style'), 'smooth-caret-style');
      sheet.textContent = caretCss;
      (scope ?? doc.head ?? doc.documentElement).append(sheet);
      layer = mark(doc.createElement('div'), 'smooth-caret-clip');
      if (preview) layer.setAttribute('data-positioned', 'relative');
      layer.setAttribute('aria-hidden', 'true');
      caret = mark(doc.createElement('div'), 'smooth-caret');
      layer.append(caret);
      parent.append(layer);
      field.setAttribute(targetAttr, '');
    }
    if (settings.smoothCaretTrail && !trail) {
      trail = createTrail(doc, trailId);
      layer.prepend(trail.element);
    } else if (!settings.smoothCaretTrail && trail) {
      trail.element.remove();
      trail = undefined;
    }
    // The preview's absolute overlay starts at the container's padding edge.
    const parentRect = preview ? parent.getBoundingClientRect() : undefined;
    const originX = parentRect ? parentRect.left + parent.clientLeft : 0;
    const originY = parentRect ? parentRect.top + parent.clientTop : 0;
    layer.style.left = `${clip.left - originX}px`;
    layer.style.top = `${clip.top - originY}px`;
    layer.style.width = `${clip.right - clip.left}px`;
    layer.style.height = `${clip.bottom - clip.top}px`;
    geometry = { box, clip, color: settings.smoothCaretColor || defaultColor };
    target = next;
    if (snapUntil > 0 && win.performance.now() < snapUntil) {
      stopFrame();
      spring = restDualCaret(next);
      paint(true);
      return;
    }
    spring ??= restDualCaret(next);
    if (frame === undefined && !isDualCaretSettled(spring, next)) {
      spring = stepDualCaret(spring, next, FIRST_FRAME_LEAD_SECONDS, settings.smoothCaretDamping);
    }
    if (isDualCaretSettled(spring, next)) {
      stopFrame();
      spring = restDualCaret(next);
      paint(true);
    } else {
      paint(false);
      if (frame === undefined) {
        lastTime = win.performance.now();
        frame = win.requestAnimationFrame(animate);
      }
    }
  }

  function handlePointerDown(event: Event) {
    if (pointerDownEvents.has(event)) return;
    pointerDownEvents.add(event);
    const path = eventElements(event);
    const active = field ?? activeEditor();
    if (!active) {
      // A genuine editor click can restore the caret after an outside press blurred it.
      if (
        outsidePointer &&
        (preview
          ? path.some((element) => preview.field.contains(element))
          : findEditor(path[0] ?? null))
      )
        outsidePointer = false;
      return;
    }
    if (path.some((element) => active.contains(element))) {
      outsidePointer = false;
      return;
    }

    outsidePointer = true;
    const previewArea = preview?.field.parentElement;
    const attachedControl = path.some((element) => {
      if (previewArea?.contains(element)) return true;
      const control = element.closest(composerControl);
      return control
        ?.closest(`${composerSelector}, [data-aether-ui="edit-inline"]`)
        ?.contains(active);
    });
    if (attachedControl) {
      clearVisual();
    } else {
      active.blur();
      clearField();
    }
  }

  function handleEdit(event: Event) {
    if (event.type === 'focusout') {
      clearField();
      return;
    }
    const active = activeEditor();
    const endsSnap =
      event.type === 'keydown' || event.type === 'input' || event.type === 'compositionend';
    const startsEditing =
      event.type === 'keydown' || event.type === 'input' || event.type === 'compositionstart';
    const inEditor =
      active &&
      (endsSnap || startsEditing) &&
      eventElements(event).some((element) => active.contains(element));
    if (outsidePointer) {
      if (!startsEditing || !inEditor) return;
      outsidePointer = false;
    }
    if (active && active !== field) refresh();
    if (!field) return;
    if (endsSnap && inEditor) snapUntil = 0;
    if (event.type === 'compositionstart') composing = 'event';
    if (event.type === 'compositionend') composing = undefined;
    if (event.type === 'input') {
      if ((event as InputEvent).isComposing) composing ??= 'input';
      else if (composing === 'input') composing = undefined;
    }
    if (composing) clearVisual(true);
    else refresh();
  }

  function suspend() {
    interaction?.abort();
    interaction = undefined;
    outsidePointer = false;
    clearField();
  }

  function syncActivity() {
    if (!win || !focused || doc.hidden || motion?.matches) {
      suspend();
      return;
    }
    if (!interaction) {
      interaction = new AbortController();
      const { signal } = interaction;
      const events = preview?.field ?? doc;
      win.addEventListener('pointerdown', handlePointerDown, { signal, capture: true });
      doc.addEventListener('pointerdown', handlePointerDown, { signal, capture: true });
      doc.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Tab') outsidePointer = false;
        },
        { signal, capture: true },
      );
      for (const type of [
        'focusin',
        'focusout',
        'input',
        'keyup',
        'keydown',
        'pointerup',
        'select',
        'compositionstart',
        'compositionend',
      ]) {
        events.addEventListener(type, handleEdit, { signal, capture: true });
      }
      doc.addEventListener('selectionchange', refresh, { signal });
      // Shadow-tree scroll events are not composed.
      preview?.root.addEventListener('scroll', refresh, { signal, capture: true, passive: true });
      doc.addEventListener('scroll', refresh, { signal, capture: true, passive: true });
      win.addEventListener('resize', refresh, { signal, passive: true });
    }
    refresh();
  }

  function unmount() {
    lifecycle?.abort();
    lifecycle = undefined;
    suspend();
    settings = undefined;
  }

  return {
    update(next: CaretEffects) {
      if (!win?.requestAnimationFrame || !next.smoothCaret) {
        unmount();
        return;
      }
      if (
        settings &&
        settings.smoothCaretWidth === next.smoothCaretWidth &&
        settings.smoothCaretDamping === next.smoothCaretDamping &&
        settings.smoothCaretTrail === next.smoothCaretTrail &&
        settings.smoothCaretColor === next.smoothCaretColor
      )
        return;
      settings = next;
      if (!lifecycle) {
        lifecycle = new AbortController();
        const { signal } = lifecycle;
        focused = doc.hasFocus();
        win.addEventListener(
          'blur',
          (event) => {
            if (event.target !== win) return;
            focused = false;
            syncActivity();
          },
          { signal },
        );
        win.addEventListener(
          'focus',
          () => {
            focused = true;
            syncActivity();
          },
          { signal },
        );
        doc.addEventListener('visibilitychange', syncActivity, { signal });
        motion?.addEventListener('change', syncActivity, { signal });
      }
      syncActivity();
    },
    unmount,
  };
}

export function createSmoothCaret(doc: Document): RendererModule {
  const controller = createSmoothCaretController(doc);
  const update = ({ config }: RendererState) => {
    if (config.enabled) controller.update(config.effects);
    else controller.unmount();
  };
  return { mount: update, update, unmount: controller.unmount };
}
