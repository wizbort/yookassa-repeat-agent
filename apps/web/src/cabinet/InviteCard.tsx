import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { ShopPublic } from '../api';
import { toast } from '../ui';

/** Invite link: Telegram deep link plus the plain web link (Telegram is throttled in Russia). */
export function InviteCard({ shop }: { shop: ShopPublic }) {
  const web = `${location.origin}/s/${encodeURIComponent(shop.inviteCode)}`;
  const [svg, setSvg] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toString(shop.inviteUrl, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#14141F', light: '#FFFFFF' } }).then(setSvg, () => setSvg(''));
  }, [shop.inviteUrl]);
  const copy = (s: string) =>
    navigator.clipboard?.writeText(s).then(() => {
      setCopied(s);
      toast('Ссылка скопирована');
    });

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Ссылка-приглашение</h2>
        <span className="muted">для покупателей магазина</span>
      </div>
      <div className="invite-card">
        {svg ? <div className="qr" role="img" aria-label="QR-код ссылки-приглашения" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="qr" />}
        <div className="stack">
          {[
            ['Telegram', shop.inviteUrl],
            ['Веб-витрина (если Telegram не открывается)', web],
          ].map(([label, url]) => (
            <label key={url} className="field" style={{ margin: 0 }}>
              <span>{label}</span>
              <div className="copy-row">
                <input readOnly value={url} onFocus={(e) => e.target.select()} />
                <button type="button" className="btn sm secondary" onClick={() => copy(url)}>
                  {copied === url ? 'Скопировано' : 'Копировать'}
                </button>
              </div>
            </label>
          ))}
          <p className="muted small">Раздайте в чате, по SMS или QR на чеке. Покупатель видит только ваш магазин — это не маркетплейс.</p>
        </div>
      </div>
    </section>
  );
}
