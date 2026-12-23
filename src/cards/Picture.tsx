import { PICTURES, type Layer, type PictureKey } from './pictures.ts';

/** One painted picture. Decoration: the card's name is always written beside it. */
export function Picture({ k, className = 'fl-pic' }: { k: PictureKey; className?: string }) {
  const layers: readonly Layer[] = PICTURES[k];
  return (
    <svg className={className} viewBox="-3 -3 106 106" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {layers.map(([fill, d, stroke = '#2a1c12', width], i) => (
        <path key={i} d={d} fill={fill} fillRule="evenodd" stroke={stroke} strokeWidth={width} />
      ))}
    </svg>
  );
}
