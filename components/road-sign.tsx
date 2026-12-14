import { useId } from 'react';
import { roadSign, SIGN_PATH, SIGN_RED, type SignKind } from '../lib/road-sign';

const FONT = 'Roboto Condensed,Arial Narrow,Arial,sans-serif';

/** A road number as the sign that stands on the road: `size` is its width. */
export function RoadSign({kind, text, size = 64}: {kind: SignKind; text: string; size?: number}) {
  const sign = roadSign(kind, text), clip = useId(), small = size < 56;
  const fit = (value: string, font: number, max: number) => value.length * font * .62 > max ? {textLength: max, lengthAdjust: 'spacingAndGlyphs' as const} : {};
  if (!sign.shield) {
    const radius = sign.round * 56, font = small ? 46 : 38;
    return <svg className="road-sign" viewBox="0 0 140 76" width={size * 1.25} height={size * 1.25 * 76 / 140} role="img" aria-label={`Дорога ${text}`}>
      <rect x="2" y="2" width="136" height="72" rx={radius + 4} fill={sign.dashed ? sign.color : '#fff'} stroke="#8d97a1" strokeWidth="1"/>
      <rect x="7" y="7" width="126" height="62" rx={radius} fill={sign.color} stroke={sign.dashed ? sign.ring : 'none'} strokeWidth="3" strokeDasharray="8 5"/>
      <g fill={sign.text} fontFamily={FONT} fontWeight="700" textAnchor="middle">
        {!small && <text x="70" y="24" fontSize="11" {...fit(sign.label, 11, 112)}>{sign.label}</text>}
        <text x="70" y={small ? 54 : 58} fontSize={font} {...fit(sign.plate, font, 112)}>{sign.plate}</text>
      </g>
    </svg>;
  }
  const top = small ? sign.code : sign.label, numberSize = small ? (sign.number.length > 3 ? 30 : sign.number.length > 2 ? 36 : 46) : (sign.number.length > 3 ? 28 : sign.number.length > 2 ? 32 : 38);
  return <svg className="road-sign" viewBox="0 0 100 102" width={size} height={size * 1.02} role="img" aria-label={`Дорога ${text}`}>
    <path d={SIGN_PATH} fill="#000" opacity=".18" transform="translate(0 2.5)"/>
    <path d={SIGN_PATH} fill="#fff" stroke="#8d97a1" strokeWidth=".9"/>
    <clipPath id={clip}><path d={SIGN_PATH} transform="translate(50 50) scale(.9) translate(-50 -50)"/></clipPath>
    <g clipPath={`url(#${clip})`}><rect width="100" height="102" fill={sign.color}/><rect width="100" height="34" fill={SIGN_RED}/><rect y="34" width="100" height="3.5" fill="#fff"/></g>
    <g fill="#fff" fontFamily={FONT} fontWeight="700" textAnchor="middle">
      <text x="50" y={small ? 28 : 25} fontSize={small ? 22 : 11.5} {...fit(top, small ? 22 : 11.5, 76)}>{top}</text>
      {!small && <text x="50" y="52" fontSize="16">{sign.code}</text>}
      <text x="50" y={small ? 73 : 80} fontSize={numberSize} {...fit(sign.number, numberSize, 76)}>{sign.number}</text>
    </g>
  </svg>;
}
