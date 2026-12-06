import type { Map as MlMap } from 'maplibre-gl';
import { VEHICLE_COLORS } from '../units';

const SIZE = 48; // drawn at 2x, displayed at 24px

function canvas(draw: (c: CanvasRenderingContext2D) => void): ImageData {
  const cv = document.createElement('canvas');
  cv.width = cv.height = SIZE;
  const c = cv.getContext('2d')!;
  c.translate(SIZE / 2, SIZE / 2);
  c.lineJoin = 'round';
  draw(c);
  return c.getImageData(0, 0, SIZE, SIZE);
}

function outlined(c: CanvasRenderingContext2D, color: string, path: () => void) {
  c.beginPath();
  path();
  c.lineWidth = 5;
  c.strokeStyle = '#fff';
  c.stroke();
  c.fillStyle = color;
  c.fill();
}

/** Top-down silhouettes, all pointing north (rotated by heading on the map). */
const SHAPES: Record<string, (c: CanvasRenderingContext2D, color: string) => void> = {
  airliner: (c, color) =>
    outlined(c, color, () => {
      c.moveTo(0, -20);
      c.lineTo(3, -14); c.lineTo(3, -5); c.lineTo(19, 4); c.lineTo(19, 8); c.lineTo(3, 3);
      c.lineTo(3, 13); c.lineTo(8, 17); c.lineTo(8, 20); c.lineTo(0, 18);
      c.lineTo(-8, 20); c.lineTo(-8, 17); c.lineTo(-3, 13); c.lineTo(-3, 3);
      c.lineTo(-19, 8); c.lineTo(-19, 4); c.lineTo(-3, -5); c.lineTo(-3, -14); c.closePath();
    }),
  evtol: (c, color) => {
    outlined(c, color, () => {
      c.moveTo(0, -16); c.lineTo(4, -10); c.lineTo(4, 14); c.lineTo(-4, 14); c.lineTo(-4, -10); c.closePath();
      c.rect(-17, -5, 34, 5);
    });
    for (const [x, y] of [[-14, -11], [14, -11], [-14, 7], [14, 7]]) {
      outlined(c, color, () => c.arc(x, y, 5, 0, Math.PI * 2));
    }
  },
  drone: (c, color) => {
    c.strokeStyle = '#fff'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(-11, -11); c.lineTo(11, 11); c.moveTo(11, -11); c.lineTo(-11, 11); c.stroke();
    c.strokeStyle = color; c.lineWidth = 3; c.stroke();
    for (const [x, y] of [[-11, -11], [11, -11], [-11, 11], [11, 11]]) outlined(c, color, () => c.arc(x, y, 5, 0, Math.PI * 2));
    outlined(c, color, () => { c.moveTo(0, -7); c.lineTo(5, 4); c.lineTo(-5, 4); c.closePath(); });
  },
  helicopter: (c, color) => {
    outlined(c, color, () => {
      c.ellipse(0, -4, 6, 10, 0, 0, Math.PI * 2);
      c.rect(-1.5, 4, 3, 16);
      c.rect(-6, 17, 12, 3);
    });
    c.beginPath(); c.arc(0, -4, 16, 0, Math.PI * 2);
    c.strokeStyle = color; c.lineWidth = 2; c.setLineDash([4, 3]); c.stroke();
  },
};

export function addAircraftIcons(map: MlMap) {
  for (const [type, draw] of Object.entries(SHAPES)) {
    const id = `ac-${type}`;
    if (!map.hasImage(id)) map.addImage(id, canvas((c) => draw(c, VEHICLE_COLORS[type])), { pixelRatio: 2 });
    const own = `ac-${type}-own`;
    if (!map.hasImage(own)) map.addImage(own, canvas((c) => { c.scale(1.1, 1.1); draw(c, VEHICLE_COLORS.ownship); }), { pixelRatio: 2 });
  }
}
