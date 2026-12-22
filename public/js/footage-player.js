// Real footage: clips by day, drone thermal stills by night, with detection boxes.
import { FOOTAGE } from './footage.js';
import { boxesAt } from '../engine/evidence.js';
const vp9 = document.createElement('video').canPlayType('video/webm; codecs="vp9"');
export const src = (n, ext) => globalThis.NJ_ASSETS?.[`${n}.${ext}`] ?? `media/${n}.${ext}`;
export const isClip = f => !f.image && !!FOOTAGE[f.media]?.v;
export const clipSrc = f => src(f.media, vp9 ? 'webm' : 'mp4');
export const picture = f => f.image || (f.media ? src(f.media, 'webp') : '');
export const posterTime = f => FOOTAGE[f.media]?.pt ?? 0;
export const boxes = (f, t) => (f.image ? [] : boxesAt(FOOTAGE[f.media], t));
