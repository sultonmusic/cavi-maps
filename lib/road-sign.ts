/**
 * The Tajik road sign: one shield shape for every official number, a red band on top and the number
 * under it. Green is РБ, РҶ and E roads, blue is AH. From Menga Maps' proposed sign standard.
 */
export type SignKind = 'rb' | 'rj' | 'ah' | 'e'
/** The outline in a 100 × 102 box. */
export const SIGN_PATH = 'M10 4 Q30 11 50 4 Q70 11 90 4 C97 17 99 29 98 45 C94 72 77 88 50 98 C23 88 6 72 2 45 C1 29 3 17 10 4 Z'
export const SIGN_RED = '#c8102e'
const SIGNS: Record<SignKind, { label: string; code: string; color: string }> = {
  rb: { label: 'РОҲИ АСОСӢ', code: 'РБ', color: '#00663d' },
  rj: { label: 'РОҲИ МАҲАЛЛӢ', code: 'РҶ', color: '#00663d' },
  ah: { label: 'РОҲИ ОСИЁ', code: 'AH', color: '#14498c' },
  e: { label: 'РОҲИ АВРУПО', code: 'E', color: '#00663d' },
}
export function isSignKind(kind: string): kind is SignKind { return kind in SIGNS }
/** What goes on the sign: the full label, the short code for a small one, the colour and the number. */
export function roadSign(kind: SignKind, text: string) {
  return { ...SIGNS[kind], number: text.replace(/^\D+/, '') }
}
