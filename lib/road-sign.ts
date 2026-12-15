/**
 * Road signs: every kind of number has its own look, everywhere it is drawn (map, card, 3D view).
 * РА (РБ in the data) is the Tajik shield with a red band (Menga Maps' proposed sign standard); РМ (РҶ in the data) a rounded green
 * plate; AH a blue one; E a square-cornered green one; an old Soviet number a white dashed plate,
 * so it never passes for an official one.
 */
export type SignKind = 'rb' | 'rj' | 'ah' | 'e' | 'old' | 'local' | 'project' | 'foreign'
/** The shield outline in a 100 × 102 box. */
export const SIGN_PATH = 'M10 4 Q30 11 50 4 Q70 11 90 4 C97 17 99 29 98 45 C94 72 77 88 50 98 C23 88 6 72 2 45 C1 29 3 17 10 4 Z'
export const SIGN_RED = '#c8102e'
type SignStyle = {
  label: string
  /** The letters on a small РБ shield. */
  code: string
  color: string; text: string; ring: string
  /** Corner radius of a plate, in parts of its height. */
  round: number
  dashed?: boolean
}
const SIGNS: Record<SignKind, SignStyle> = {
  rb: { label: 'РОҲИ АСОСӢ', code: 'РА', color: '#00663d', text: '#ffffff', ring: '#ffffff', round: 0 },
  rj: { label: 'РОҲИ МАҲАЛЛӢ', code: 'РМ', color: '#0b7a43', text: '#ffffff', ring: '#ffffff', round: 0.34 },
  ah: { label: 'РОҲИ ОСИЁ', code: 'РО', color: '#1650b0', text: '#ffffff', ring: '#ffffff', round: 0.16 },
  e: { label: 'РОҲИ АВРУПО', code: 'E', color: '#157a2c', text: '#ffffff', ring: '#ffffff', round: 0.04 },
  old: { label: 'РАҚАМИ КӮҲНА', code: '', color: '#ffffff', text: '#2b2b2b', ring: '#6f6f6f', round: 0.18, dashed: true },
  local: { label: 'РОҲ', code: '', color: '#ffffff', text: '#2b2b2b', ring: '#6f6f6f', round: 0.18 },
  foreign: { label: 'РОҲ', code: '', color: '#5b6670', text: '#ffffff', ring: '#ffffff', round: 0.18 },
  // A Cavi Maps number is not official: its own colour, a dashed edge and the project's name.
  project: { label: 'CAVI MAPS', code: '', color: '#0d7f86', text: '#ffffff', ring: '#ffffff', round: 0.3, dashed: true },
}
export function isSignKind(kind: string): kind is SignKind { return Object.hasOwn(SIGNS, kind) }
/** How a sign looks and what goes on it. `number` is for the shield, `plate` for a rectangular sign. */
export function roadSign(kind: SignKind, text: string) {
  return { ...SIGNS[kind], shield: kind === 'rb', number: text.replace(/^\D+/, ''), plate: kind === 'rj' || kind === 'ah' ? text.replace(/^(\D+)/, '$1 ') : text }
}
