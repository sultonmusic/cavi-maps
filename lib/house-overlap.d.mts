/** The area of a flat outline [x0, y0, x1, y1, …] without its closing corner. */
export function ringArea(ring: readonly number[]): number;
/** The exact area two simple flat outlines share. */
export function overlapArea(a: readonly number[], b: readonly number[]): number;
/** The box [minX, minY, maxX, maxY] of a flat outline. */
export function ringBox(ring: readonly number[]): [number, number, number, number];
/** Whether two boxes share more than an edge. */
export function boxesMeet(a: readonly number[], b: readonly number[]): boolean;
/** `ring` cut back along one wall line of `other`, or null when no single wall cut does it. */
export function cutBack(ring: readonly number[], other: readonly number[], limits: { left: number; spare: number }): number[] | null;
