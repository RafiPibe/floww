// Hand-drawn art slot. Drop src/art/<card-id>.png (or .svg, .webp) into the
// repo and that card shows the file in its art box instead of the code icons.
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';

const files = import.meta.glob('../art/*.{png,svg,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const ART: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.(png|svg|webp)$/, '');
  ART[name] = url;
}

export function artFor(id: CardId): string | null {
  return Object.hasOwn(ART, id) ? ART[id]! : null;
}
