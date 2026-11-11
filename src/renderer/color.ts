// Cor dominante da capa do álbum, para destaque e para o tema "capa com blur".

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const cache = new Map<string, Promise<Rgb | null>>();

export function dominantColor(dataUrl: string): Promise<Rgb | null> {
  let pending = cache.get(dataUrl);
  if (!pending) {
    pending = compute(dataUrl);
    cache.set(dataUrl, pending);
    if (cache.size > 16) cache.delete(cache.keys().next().value as string);
  }
  return pending;
}

function compute(dataUrl: string): Promise<Rgb | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const size = 24;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);

      // Média ponderada pela saturação: cores vivas pesam mais que cinzas.
      let r = 0;
      let g = 0;
      let b = 0;
      let total = 0;
      for (let i = 0; i < data.length; i += 4) {
        const pr = data[i];
        const pg = data[i + 1];
        const pb = data[i + 2];
        const max = Math.max(pr, pg, pb);
        const min = Math.min(pr, pg, pb);
        const weight = 0.15 + (max === 0 ? 0 : (max - min) / max) * (max / 255);
        r += pr * weight;
        g += pg * weight;
        b += pb * weight;
        total += weight;
      }
      resolve(total ? { r: r / total, g: g / total, b: b / total } : null);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/** Ajusta a luminosidade mantendo o tom. `target` vai de 0 (preto) a 1 (branco). */
export function withLightness({ r, g, b }: Rgb, target: number): Rgb {
  const current = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 || 0.01;
  const factor = target / current;
  const clamp = (v: number) => Math.max(0, Math.min(255, v * factor));
  return { r: clamp(r), g: clamp(g), b: clamp(b) };
}

export function css({ r, g, b }: Rgb, alpha = 1): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}
