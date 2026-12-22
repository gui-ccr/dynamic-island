// Imagens de fundo das abas: dunas desenhadas aqui, papel de parede do Windows ou imagem da pessoa.
import { accent } from './bot-core';
import type { Scene } from './look';
import { native } from './store';

/** Já reduzidas ao tamanho da tela (a original pode ter 25 MB). */
const ready = new Map<string, string>();
const loading = new Set<string>();

const keyOf = (scene: Scene) => (scene === 'dunes' ? `dunes ${accent()}` : scene);

/** Imagem já desfocada: o filtro do CSS seria refeito pela placa de vídeo a cada quadro. */
export async function blurred(src: string, amount: number, width: number, saturate = 1): Promise<string> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const k = width / image.width;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.max(1, Math.round(image.height * k));
  const g = canvas.getContext('2d');
  if (!g) return src;
  g.filter = `blur(${amount}px) saturate(${saturate})`;
  // Sobra em volta: sem ela o desfoque escurece as bordas.
  const m = amount * 2;
  g.drawImage(image, -m, -m, canvas.width + m * 2, canvas.height + m * 2);
  return canvas.toDataURL('image/jpeg', 0.88);
}

/** Endereço da imagem, ou '' enquanto carrega (`done` avisa quando chegar). */
export function sceneImage(scene: Scene, done: () => void, blur = 0): string {
  const sharp = sharpImage(scene, done);
  if (!sharp || !blur) return sharp;
  const key = `${keyOf(scene)} blur ${blur}`;
  const found = ready.get(key);
  if (found !== undefined) return found;
  if (!loading.has(key)) {
    loading.add(key);
    // Metade do tamanho basta: não há detalhe fino numa imagem desfocada.
    void blurred(sharp, blur * 0.7, 820)
      .catch(() => sharp)
      .then((url) => {
        loading.delete(key);
        // A cor ou a imagem mudou enquanto desfocava: este resultado já não serve.
        if (ready.get(keyOf(scene)) === sharp) ready.set(key, url);
        done();
      });
  }
  return sharp;
}

function sharpImage(scene: Scene, done: () => void): string {
  if (scene === 'none' || scene === 'black') return '';
  const key = keyOf(scene);
  const found = ready.get(key);
  if (found !== undefined) return found;
  if (scene === 'dunes') {
    for (const old of [...ready.keys()]) if (old.startsWith('dunes')) ready.delete(old);
    const url = dunes(accent());
    ready.set(key, url);
    return url;
  }
  if (loading.has(key)) return '';
  loading.add(key);
  void native<string | null>('background_get', { kind: scene }).then((data) => {
    loading.delete(key);
    if (!data) {
      ready.set(key, '');
      return;
    }
    const image = new Image();
    image.onload = () => {
      const k = Math.min(1, 1650 / image.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * k);
      canvas.height = Math.round(image.height * k);
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
      ready.set(key, canvas.toDataURL('image/jpeg', 0.86));
      done();
    };
    image.src = data;
  });
  return '';
}

/** Muda quando uma imagem termina de carregar. */
export const scenesReady = () => [...ready.keys()].join();

/** Abre a escolha de arquivo. Verdadeiro se a pessoa escolheu uma imagem. */
export async function pickImage(): Promise<boolean> {
  const ok = (await native<boolean>('background_pick')) === true;
  if (ok) for (const old of [...ready.keys()]) if (old.startsWith('mine')) ready.delete(old);
  return ok;
}

/** Dunas à noite, desenhadas aqui: cristas com a luz na cor do tema. */
function dunes(color: string): string {
  const canvas = document.createElement('canvas');
  const [w, hgt] = [1640, 820];
  canvas.width = w;
  canvas.height = hgt;
  const g = canvas.getContext('2d');
  if (!g) return '';
  const sky = g.createLinearGradient(0, 0, 0, hgt);
  sky.addColorStop(0, '#16201f');
  sky.addColorStop(0.5, '#34463d');
  sky.addColorStop(1, '#0b0c0b');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, hgt);
  const moon = g.createRadialGradient(1090, 250, 10, 1090, 250, 520);
  moon.addColorStop(0, `${color}aa`);
  moon.addColorStop(0.35, `${color}3a`);
  moon.addColorStop(1, `${color}00`);
  g.fillStyle = moon;
  g.fillRect(0, 0, w, hgt);
  const LAYERS = 9;
  for (let i = 0; i < LAYERS; i += 1) {
    const depth = i / (LAYERS - 1);
    const base = hgt * (0.42 + depth * 0.5);
    const y = (x: number) =>
      base + Math.sin(x / (300 - depth * 90) + i * 2.1) * (26 + depth * 34) + Math.sin(x / (120 + i * 9) + i * 4.7) * (7 + depth * 9);
    g.beginPath();
    g.moveTo(0, hgt);
    for (let x = 0; x <= w; x += 6) g.lineTo(x, y(x));
    g.lineTo(w, hgt);
    g.closePath();
    const body = g.createLinearGradient(0, base - 60, 0, base + 190);
    const shade = Math.round(62 - depth * 40);
    body.addColorStop(0, `rgb(${shade}, ${shade + 10}, ${shade + 4})`);
    body.addColorStop(1, '#080a09');
    g.fillStyle = body;
    g.fill();
    // A crista pega mais luz perto da lua.
    const light = g.createLinearGradient(0, 0, w, 0);
    light.addColorStop(0, `${color}10`);
    light.addColorStop(0.66, `${color}${Math.round(230 - depth * 120).toString(16)}`);
    light.addColorStop(1, `${color}18`);
    g.strokeStyle = light;
    g.lineWidth = 2;
    g.beginPath();
    for (let x = 0; x <= w; x += 6) g.lineTo(x, y(x));
    g.stroke();
  }
  return canvas.toDataURL('image/jpeg', 0.9);
}
