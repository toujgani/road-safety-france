import L from 'leaflet';

export type EventPoint = [latitude: number, longitude: number, hour: number];
const palette = ['#2748cc', '#188bfd', '#00e4ef', '#4af7ac', '#ffdf4c', '#ff8239', '#ff3052'];

// Accumulate one Gaussian kernel per occupied grid cell. Repeated coordinates
// contribute their full count, even in the centre of a dense city.
function smooth(cells: Float32Array, width: number, radius: number) {
  const output = new Float32Array(cells.length);
  const offsets: number[] = [];
  const weights: number[] = [];
  const extent = Math.ceil(radius);
  for (let y = -extent; y <= extent; y++) {
    for (let x = -extent; x <= extent; x++) {
      const square = (x * x + y * y) / (radius * radius);
      if (square > 1) continue;
      offsets.push(y * width + x);
      weights.push(Math.exp(-4.5 * square));
    }
  }
  // Cells have a border of at least one radius on each side.
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    for (let j = 0; j < offsets.length; j++) output[i + offsets[j]] += weights[j] * cells[i];
  }
  return output;
}

const ramp = palette.map((c) => [1, 3, 5].map((start) => parseInt(c.slice(start, start + 2), 16)));

export function drawDensity(
  canvas: HTMLCanvasElement,
  map: L.Map,
  points: EventPoint[],
  hour: number | null,
  radius: number,
) {
  const size = map.getSize();
  const step = Math.max(1, Math.ceil(size.x / 1150));
  const r = radius / step;
  const pad = 2 * Math.ceil(r);
  const width = Math.ceil(size.x / step) + pad * 2;
  const height = Math.ceil(size.y / step) + pad * 2;
  const cells = new Float32Array(width * height);
  const visible = Array<number>(24).fill(0);
  const topLeft = map.containerPointToLayerPoint([0, 0]);
  const origin = map.getPixelOrigin().add(topLeft);
  const zoom = map.getZoom();
  for (const [lat, lng, h] of points) {
    const pixel = map.project([lat, lng], zoom).subtract(origin);
    if (pixel.x < -radius || pixel.y < -radius || pixel.x >= size.x + radius || pixel.y >= size.y + radius)
      continue;
    if (pixel.x >= 0 && pixel.y >= 0 && pixel.x < size.x && pixel.y < size.y) visible[h]++;
    if (hour === null || h === hour) {
      const x = Math.floor(pixel.x / step) + pad;
      const y = Math.floor(pixel.y / step) + pad;
      cells[y * width + x]++;
    }
  }
  const density = smooth(cells, width, r);
  // Keep the same colour scale across the 24 hours for a given zoom and radius.
  // The logarithm keeps lower-volume corridors visible next to major cities.
  const scale = Math.pow(2, (6 - zoom) * 1.58) * (radius / 14) ** 1.6;
  const max = Math.max(3, scale * (hour === null ? 610 : 35));
  const denominator = Math.log1p(max * 2);
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = width * step + 'px';
  canvas.style.height = height * step + 'px';
  L.DomUtil.setPosition(canvas, topLeft.subtract([pad * step, pad * step]));
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(width, height);
  for (let i = 0; i < density.length; i++) {
    if (!density[i]) continue;
    const t = Math.min(1, Math.log1p(density[i] * 2) / denominator);
    const s = Math.pow(t, 1.42) * (ramp.length - 1);
    const j = Math.min(ramp.length - 2, Math.floor(s));
    for (let ch = 0; ch < 3; ch++)
      pixels.data[i * 4 + ch] = ramp[j][ch] + (ramp[j + 1][ch] - ramp[j][ch]) * (s - j);
    pixels.data[i * 4 + 3] = Math.min(242, t * 386);
  }
  ctx.putImageData(pixels, 0, 0);
  return visible;
}
