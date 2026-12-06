import { useState, type ReactNode } from 'react';
import type { Product } from './api';

/** Our own flat category illustrations (viewBox 64×64, brand palette): no logos, no product photos. */
const V = '#5b3bf0';
const L = '#a496ff';
const S = '#ece8fe';
const W = '#ffffff';

export type ArtKind =
  | 'dry' | 'wet' | 'litter' | 'pads' | 'care' | 'accessory'
  | 'water19' | 'water5' | 'cups' | 'coffee' | 'supplement' | 'box';

const ART: Record<ArtKind, ReactNode> = {
  dry: (
    <>
      <path d="M20 14h24l4 8v28a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V22z" fill={V} />
      <path d="M20 14h24l4 8H16z" fill={L} />
      <ellipse cx="32" cy="38" rx="9" ry="7" fill={W} />
      <circle cx="28" cy="37" r="1.8" fill={V} /><circle cx="33" cy="35" r="1.8" fill={V} /><circle cx="35" cy="40" r="1.8" fill={V} />
    </>
  ),
  wet: (
    <>
      <path d="M22 12h20l2 6-2 36H22l-2-36z" fill={L} />
      <rect x="20" y="12" width="24" height="6" rx="2" fill={V} />
      <path d="M28 34c0-3 2-5 4-5s4 2 4 5-2 5-4 5-4-2-4-5z" fill={W} />
      <circle cx="27" cy="29" r="1.6" fill={W} /><circle cx="37" cy="29" r="1.6" fill={W} />
    </>
  ),
  litter: (
    <>
      <path d="M16 22h32l-3 30a3 3 0 0 1-3 2H22a3 3 0 0 1-3-2z" fill={V} />
      <rect x="14" y="18" width="36" height="6" rx="3" fill={L} />
      <path d="M22 18c0-6 4-9 10-9s10 3 10 9" fill="none" stroke={L} strokeWidth="3" strokeLinecap="round" />
      <circle cx="27" cy="36" r="2" fill={W} /><circle cx="33" cy="41" r="2" fill={W} /><circle cx="38" cy="34" r="2" fill={W} />
    </>
  ),
  pads: (
    <>
      <rect x="14" y="16" width="36" height="32" rx="4" fill={W} stroke={L} strokeWidth="3" />
      <rect x="20" y="22" width="24" height="20" rx="3" fill={S} />
      <path d="M24 32h16M32 26v12" stroke={L} strokeWidth="2" strokeLinecap="round" opacity=".7" />
      <rect x="14" y="44" width="36" height="6" rx="3" fill={V} />
    </>
  ),
  care: (
    <>
      <rect x="22" y="22" width="20" height="32" rx="6" fill={V} />
      <rect x="27" y="14" width="10" height="9" rx="2" fill={L} />
      <rect x="35" y="11" width="10" height="4" rx="2" fill={L} />
      <rect x="26" y="32" width="12" height="12" rx="3" fill={W} />
      <circle cx="44" cy="30" r="3" fill={S} stroke={L} /><circle cx="47" cy="38" r="2" fill={S} stroke={L} />
    </>
  ),
  accessory: (
    <>
      <rect x="18" y="50" width="28" height="5" rx="2.5" fill={V} />
      <rect x="27" y="14" width="10" height="38" rx="3" fill={L} />
      <path d="M27 20h10M27 26h10M27 32h10M27 38h10M27 44h10" stroke={V} strokeWidth="1.6" opacity=".55" />
      <circle cx="32" cy="12" r="5" fill={V} />
    </>
  ),
  water19: (
    <>
      <rect x="27" y="8" width="10" height="6" rx="2" fill={V} />
      <path d="M24 14h16v4c6 2 8 6 8 10v20c0 4-3 6-6 6H22c-3 0-6-2-6-6V28c0-4 2-8 8-10z" fill={L} />
      <path d="M16 32h32M16 42h32" stroke={W} strokeWidth="2" opacity=".7" />
      <path d="M22 22c-2 2-3 4-3 7" stroke={W} strokeWidth="2" strokeLinecap="round" fill="none" />
    </>
  ),
  water5: (
    <>
      <path d="M36 16h6a4 4 0 0 1 4 4v6" fill="none" stroke={V} strokeWidth="3" strokeLinecap="round" />
      <rect x="27" y="10" width="8" height="5" rx="2" fill={V} />
      <path d="M22 16h18c4 0 6 3 6 6v28c0 3-2 4-4 4H20c-2 0-4-1-4-4V22c0-3 2-6 6-6z" fill={L} />
      <path d="M16 36h30" stroke={W} strokeWidth="2" opacity=".7" />
    </>
  ),
  cups: (
    <>
      <path d="M18 20h16l-2 32h-12z" fill={L} />
      <path d="M30 14h16l-2 32h-12z" fill={V} />
      <path d="M31 22h14" stroke={W} strokeWidth="2" opacity=".6" />
    </>
  ),
  coffee: (
    <>
      <path d="M20 16h24l2 6v28a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4V22z" fill={V} />
      <path d="M20 16h24l2 6H18z" fill={L} />
      <ellipse cx="32" cy="38" rx="6" ry="8" fill={W} transform="rotate(25 32 38)" />
      <path d="M29 32c4 3 2 9 6 12" stroke={V} strokeWidth="1.8" fill="none" />
    </>
  ),
  supplement: (
    <>
      <rect x="20" y="12" width="24" height="8" rx="2" fill={V} />
      <rect x="18" y="19" width="28" height="35" rx="6" fill={L} />
      <rect x="22" y="28" width="20" height="16" rx="3" fill={W} />
      <rect x="27" y="33" width="10" height="5" rx="2.5" fill={V} />
    </>
  ),
  box: (
    <>
      <path d="M32 12 50 21v22L32 52 14 43V21z" fill={L} />
      <path d="M32 30 50 21v22L32 52z" fill={V} />
      <path d="M14 21 32 30l18-9" fill="none" stroke={W} strokeWidth="1.5" opacity=".6" />
    </>
  ),
};

/** Picks an illustration by title + category keywords (first match wins). */
export function artKind(p: Pick<Product, 'title' | 'category'>): ArtKind {
  const t = `${p.title} ${p.category}`.toLowerCase();
  if (/вод|water/.test(t)) return /\b1[89]([.,]\d)?\s*л|бутыл[ьк]\s*19/.test(t) ? 'water19' : 'water5';
  if (/стакан/.test(t)) return 'cups';
  if (/кофе|coffee/.test(t)) return 'coffee';
  if (/бад|витамин|омега|капсул|таблет/.test(t)) return 'supplement';
  if (/пел[её]н/.test(t)) return 'pads';
  if (/помп|кулер|подставк|диспенсер/.test(t)) return 'box';
  if (/когтеточ|игрушк|ошейник|поводок|миск|аксессуар|лежанк/.test(t)) return 'accessory';
  if (/шампун|уход|расч[её]ск|спрей|капли/.test(t)) return 'care';
  if (/наполнит/.test(t)) return 'litter';
  if (/влажн|пауч|консерв|паштет|кусочк/.test(t)) return 'wet';
  if (/корм|сух/.test(t)) return 'dry';
  return 'box';
}

/** imageUrl from the price list column «Фото» (server field), else the category illustration. */
export function ProductImage({ p, size, children }: { p: Product; size: number; children?: ReactNode }) {
  const url = (p as Product & { imageUrl?: string | null }).imageUrl;
  const [broken, setBroken] = useState<string | null>(null);
  const useUrl = url && /^https?:\/\//i.test(url) && broken !== url;
  return (
    <span className="pimg" style={{ width: size, height: size }} aria-hidden>
      {useUrl ? (
        <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(url)} />
      ) : (
        <svg viewBox="0 0 64 64">{ART[artKind(p)]}</svg>
      )}
      {children}
    </span>
  );
}
