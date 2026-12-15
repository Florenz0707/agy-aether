import type { ActivityPhase } from '../shared/effects.ts';
import type { MascotSprite } from '../shared/mascot-sprites.ts';

export function sizeMascotCanvas(canvas: HTMLCanvasElement, sprite: MascotSprite, scale: number) {
  canvas.style.width = `${sprite.width * scale}px`;
  canvas.style.height = `${sprite.height * scale}px`;
  canvas.style.imageRendering = 'pixelated';
}

export function drawMascotFrame(
  canvas: HTMLCanvasElement,
  sprite: MascotSprite,
  phase: ActivityPhase = 'idle',
  frameIndex = 0,
  scale = 2,
) {
  if (canvas.width !== sprite.width || canvas.height !== sprite.height) {
    canvas.width = sprite.width;
    canvas.height = sprite.height;
    sizeMascotCanvas(canvas, sprite, scale);
  }
  const frame = sprite.animations[phase].frames[frameIndex];
  const ctx = canvas.getContext('2d');
  if (!ctx || !frame) return;

  ctx.clearRect(0, 0, sprite.width, sprite.height);
  frame.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const pixel = row.charAt(x);
      const color = sprite.palette[pixel];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  });
}
