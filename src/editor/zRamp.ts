// The morph editor's z-index colours: a fixed ramp (cool = further back, grey = 0, warm = in front), the same wherever a
// level shows — washes over the pictures, mesh faces, points, the scale.
import { Z_MAX } from '../gen/morph';

/** −Z_MAX … +Z_MAX */
const RAMP = ['#6a1b9a', '#5e35b1', '#3949ab', '#1e88e5', '#26c6da', '#9e9e9e', '#8bc34a', '#fdd835', '#fb8c00', '#e53935', '#d81b60'];
export const Z_LEVELS = Array.from({ length: 2 * Z_MAX + 1 }, (_, i) => i - Z_MAX);

/** the colour of a level (in between two: blended) */
export function zRgb(z: number): [number, number, number] {
  const t = Math.max(0, Math.min(2 * Z_MAX, z + Z_MAX)), i = Math.min(2 * Z_MAX - 1, Math.floor(t)), f = t - i;
  const c = (k: number, o: number) => parseInt(RAMP[k].slice(o, o + 2), 16);
  return [1, 3, 5].map((o) => Math.round(c(i, o) + (c(i + 1, o) - c(i, o)) * f)) as [number, number, number];
}
export const zColor = (z: number, a = 1) => `rgba(${zRgb(z).join(',')},${a})`;
/** how strongly a level washes over the pictures (0 stays readable) */
export const zWash = (z: number) => (z ? 0.62 : 0.35);
/** drawRigPair's tint for the z-index view */
export const zTint = (z: number): [number, number, number, number] => [...(zRgb(z).map((v) => v / 255) as [number, number, number]), zWash(z)];
export const zName = (z: number) => (z > 0 ? `+${z}` : z < 0 ? `−${-z}` : '0');
