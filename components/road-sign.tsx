import { useId } from 'react';
import { roadSign, SIGN_PATH, SIGN_RED, type SignKind } from '../lib/road-sign';

const FONT = 'Roboto Condensed,Arial Narrow,Arial,sans-serif';

/** A road number as the sign that stands on the road. Small signs carry the code instead of the full label. */
export function RoadSign({kind, text, size = 64}: {kind: SignKind; text: string; size?: number}) {
  const sign = roadSign(kind, text), clip = useId(), small = size < 56, top = small ? sign.code : sign.label;
  const fit = (value: string, font: number) => value.length * font * .62 > 76 ? {textLength: 76, lengthAdjust: 'spacingAndGlyphs' as const} : {};
  const numberSize = sign.number.length > 3 ? 30 : sign.number.length > 2 ? 36 : 46;
  return <svg className="road-sign" viewBox="0 0 100 102" width={size} height={size * 1.02} role="img" aria-label={`Дорога ${text}`}>
    <path d={SIGN_PATH} fill="#000" opacity=".18" transform="translate(0 2.5)"/>
    <path d={SIGN_PATH} fill="#fff" stroke="#8d97a1" strokeWidth=".9"/>
    <clipPath id={clip}><path d={SIGN_PATH} transform="translate(50 50) scale(.9) translate(-50 -50)"/></clipPath>
    <g clipPath={`url(#${clip})`}><rect width="100" height="102" fill={sign.color}/><rect width="100" height="34" fill={SIGN_RED}/><rect y="34" width="100" height="3.5" fill="#fff"/></g>
    <g fill="#fff" fontFamily={FONT} fontWeight="700" textAnchor="middle">
      <text x="50" y={small ? 28 : 25} fontSize={small ? 22 : 11.5} {...fit(top, small ? 22 : 11.5)}>{top}</text>
      <text x="50" y="73" fontSize={numberSize} {...fit(sign.number, numberSize)}>{sign.number}</text>
    </g>
  </svg>;
}
