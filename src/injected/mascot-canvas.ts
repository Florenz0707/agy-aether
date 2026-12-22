import type { MascotId } from '../shared/config.ts';
import type { ActivityPhase } from '../shared/effects.ts';
import type { LoadedMascotPack } from '../shared/mascot-pack.ts';
import { getMascotSprite, type MascotSprite } from '../shared/mascot-sprites.ts';

export type MascotPose = ActivityPhase | 'walk';

export function sizeMascotCanvas(
  canvas: HTMLElement,
  sprite: { width: number; height: number },
  scale: number,
) {
  canvas.style.width = `${sprite.width * scale}px`;
  canvas.style.height = `${sprite.height * scale}px`;
  canvas.style.imageRendering = 'pixelated';
}

function resizeBitmap(canvas: HTMLCanvasElement, width: number, height: number) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

export function drawMascotFrame(
  canvas: HTMLCanvasElement,
  sprite: MascotSprite,
  phase: MascotPose = 'idle',
  frameIndex = 0,
  scale = 2,
) {
  resizeBitmap(canvas, sprite.width, sprite.height);
  sizeMascotCanvas(canvas, sprite, scale);
  const frame = sprite.animations[phase].frames[frameIndex];
  const ctx = canvas.getContext('2d');
  if (!ctx || !frame) return;

  ctx.clearRect(0, 0, sprite.width, sprite.height);
  frame.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = sprite.palette[row.charAt(x)];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  });
}

export function drawSpriteSheetFrame(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  { frameWidth: width, frameHeight: height }: { frameWidth: number; frameHeight: number },
  row: number,
  frameIndex = 0,
  scale = 2,
) {
  if (
    !image.complete ||
    (frameIndex + 1) * width > image.naturalWidth ||
    (row + 1) * height > image.naturalHeight
  )
    return false;
  resizeBitmap(canvas, width, height);
  sizeMascotCanvas(canvas, { width, height }, scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(image, frameIndex * width, row * height, width, height, 0, 0, width, height);
  return true;
}

export function getMascotPack(packs: readonly LoadedMascotPack[] | undefined, id: MascotId) {
  return id.startsWith('custom:') ? packs?.find((pack) => pack.id === id.slice(7)) : undefined;
}

export function createMascotVisual(
  doc: Document,
  id: MascotId,
  pack: LoadedMascotPack | undefined,
  signal: AbortSignal,
) {
  const sprite = getMascotSprite(id);
  const manifest = pack?.manifest;
  const facing: 1 | -1 = pack ? 1 : sprite.facing;
  const fit =
    manifest?.kind === 'spritesheet'
      ? Math.min(16 / manifest.frameHeight, 24 / manifest.frameWidth)
      : 1;
  const width = manifest?.kind === 'spritesheet' ? manifest.frameWidth * fit : sprite.width;
  const height = manifest?.kind === 'spritesheet' ? manifest.frameHeight * fit : sprite.height;
  const element = doc.createElement('span');
  element.setAttribute('data-aether-ui', 'mascot-visual');
  element.setAttribute('aria-hidden', 'true');
  const canvas = doc.createElement('canvas');
  canvas.setAttribute('data-aether-ui', 'mascot-canvas');
  element.append(canvas);
  const image = manifest ? doc.createElement('img') : undefined;
  if (image) {
    image.setAttribute('data-aether-ui', 'mascot-image');
    image.alt = '';
    image.draggable = false;
    image.hidden = true;
    // Sheet images remain off-stage. Animated images are visible only during active playback.
    if (manifest?.kind === 'gif') element.append(image);
  }
  let currentUrl: string | undefined;
  let previewUrl: string | undefined;
  let pose: MascotPose = 'idle';
  let frame = 0;
  let scale = 2;
  let animated = false;
  let paused = false;

  function size(next: number) {
    scale = next;
    sizeMascotCanvas(element, { width, height }, next);
    sizeMascotCanvas(canvas, { width, height }, next);
    if (image) sizeMascotCanvas(image, { width, height }, next);
  }

  function asset() {
    if (manifest?.kind === 'spritesheet') return pack?.assets[manifest.image];
    if (manifest?.kind === 'gif')
      return pack?.assets[manifest.states[pose] ?? manifest.states.idle];
  }

  function syncImage() {
    if (paused || !image || !manifest) return false;
    if (manifest.kind === 'spritesheet') {
      const step = manifest.states[pose] ?? manifest.states.idle;
      return drawSpriteSheetFrame(canvas, image, manifest, step.row, frame, scale * fit);
    }
    if (!image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return false;
    const ctx = canvas.getContext('2d');
    if (ctx && currentUrl !== previewUrl) {
      resizeBitmap(canvas, width, height);
      const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      const drawWidth = image.naturalWidth * fit;
      const drawHeight = image.naturalHeight * fit;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, (width - drawWidth) / 2, height - drawHeight, drawWidth, drawHeight);
      previewUrl = currentUrl;
    }
    if (animated) {
      image.hidden = false;
      canvas.hidden = true;
    } else {
      stopGif();
    }
    return true;
  }

  function stopGif() {
    if (!image || manifest?.kind !== 'gif') return;
    image.hidden = true;
    canvas.hidden = false;
    image.removeAttribute('src');
    currentUrl = undefined;
  }

  image?.addEventListener('load', syncImage, { signal });
  image?.addEventListener(
    'error',
    () => {
      if (image) image.hidden = true;
      canvas.hidden = false;
    },
    { signal },
  );

  return {
    element,
    canvas,
    facing,
    width,
    height,
    size,
    animation(phase: MascotPose) {
      if (manifest?.kind === 'spritesheet') {
        const step = manifest.states[phase] ?? manifest.states.idle;
        return { frames: step.frames, frameMs: step.frameMs ?? 160 };
      }
      const step = sprite.animations[phase];
      return { frames: manifest?.kind === 'gif' ? 1 : step.frames.length, frameMs: step.frameMs };
    },
    paint(next: MascotPose, index: number, nextScale: number, play: boolean) {
      paused = false;
      pose = next;
      frame = index;
      animated = play;
      size(nextScale);
      const url = asset();
      if (image && url) {
        if (manifest?.kind === 'gif' && !animated && previewUrl === url) {
          stopGif();
          return;
        }
        if (currentUrl !== url) {
          currentUrl = url;
          image.hidden = true;
          canvas.hidden = false;
          image.src = url;
        }
        if (syncImage()) return;
      }
      previewUrl = undefined;
      const fallbackFrame = index % sprite.animations[pose].frames.length;
      drawMascotFrame(canvas, sprite, pose, fallbackFrame, nextScale);
      size(nextScale);
    },
    pause() {
      paused = true;
      stopGif();
      return !!image;
    },
    destroy() {
      image?.removeAttribute('src');
    },
  };
}
