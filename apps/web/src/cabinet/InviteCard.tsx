import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { ShopPublic } from '../api';

/** Invite link: Telegram deep link plus the plain web link (Telegram is throttled in Russia). */
export function InviteCard({ shop }: { shop: ShopPublic }) {
  const web = `${location.origin}/s/${encodeURIComponent(shop.inviteCode)}`;
  const [svg, setSvg] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toString(shop.inviteUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setSvg, () => setSvg(''));
  }, [shop.inviteUrl]);
  const copy = (s: string) => navigator.clipboard?.writeText(s).then(() => setCopied(s));

  return (
    <div className="card">
      <h2>Ссылка-приглашение</h2>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        {svg && <div className="qr" role="img" aria-label="QR-код ссылки-приглашения" dangerouslySetInnerHTML={{ __html: svg }} />}
        <div className="stack" style={{ flex: 1, minWidth: 220 }}>
          {[
            ['Telegram', shop.inviteUrl],
            ['Веб-витрина', web],
          ].map(([label, url]) => (
            <div key={url}>
              <label>{label}</label>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={label} />
                <button className="btn soft small" onClick={() => copy(url)}>{copied === url ? 'Скопировано' : 'Копировать'}</button>
              </div>
            </div>
          ))}
          <p className="hint small">Раздавайте как удобно: в чате, по телефону, QR на чеке или упаковке. Покупатель видит только ваш магазин.</p>
        </div>
      </div>
    </div>
  );
}
