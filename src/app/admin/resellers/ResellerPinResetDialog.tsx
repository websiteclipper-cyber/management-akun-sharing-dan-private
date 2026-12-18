'use client';

import { useEffect, useRef, useState } from 'react';
import { normalizeWhatsAppPhone } from '@/lib/phone';
import styles from './pin-reset-dialog.module.css';

interface ResetLink {
  url: string;
  expiresAt: string;
}

interface Props {
  reseller: { id: string; name: string; phone: string; ref_code: string };
  onClose: () => void;
}

export default function ResellerPinResetDialog({ reseller, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState<ResetLink | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const phone = normalizeWhatsAppPhone(reseller.phone);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  async function createLink() {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/reseller-pin/reset-link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('admin_token') || ''}`,
        },
        body: JSON.stringify({ reseller_id: reseller.id, phone: reseller.phone }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || 'Link reset belum bisa dibuat.');
        return;
      }

      setLink({ url: new URL(result.reset_path, window.location.origin).href, expiresAt: result.expires_at });
    } catch {
      setError('Gagal terhubung ke server. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  }

  async function copyLink(url: string) {
    setError('');
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError('Gagal menyalin otomatis. Pilih dan salin link di kolom di atas.');
    }
  }

  const whatsappMessage = link && [
    `Halo ${reseller.name}, ini link reset PIN PastiPremium untuk kode referral ${reseller.ref_code}.`,
    link.url,
    'Link ini sekali pakai dan berlaku 30 menit sejak dibuat. Buka link untuk membuat PIN baru Anda dan simpan PIN itu untuk diri sendiri.',
  ].join('\n\n');

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="reseller-pin-reset-title"
      onClose={onClose}
      onCancel={event => { if (loading) event.preventDefault(); }}
    >
      <h2 id="reseller-pin-reset-title">Reset PIN Mitra</h2>
      <p><strong>{reseller.name}</strong> · {reseller.ref_code}</p>
      {phone ? <p>WhatsApp terdaftar <strong>+{phone}</strong></p> : (
        <p>Isi nomor WhatsApp yang valid di profil mitra untuk membuat link reset.</p>
      )}

      {link ? (
        <>
          <label className="form-label" htmlFor="reseller-reset-url">Link sekali pakai</label>
          <input id="reseller-reset-url" className="form-input" readOnly value={link.url} onFocus={event => event.target.select()} />
          <p role="status">Berlaku sampai {new Intl.DateTimeFormat('id-ID', {
            hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta',
          }).format(new Date(link.expiresAt))} WIB.</p>
        </>
      ) : phone && (
        <p>Pastikan permintaan berasal dari nomor terdaftar ini. Membuat link baru akan membatalkan link sebelumnya.</p>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}

      <div className={styles.actions}>
        <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => dialog.current?.close()}>
          {link ? 'Tutup' : 'Batal'}
        </button>
        {link && phone && whatsappMessage ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void copyLink(link.url)}>
              {copied ? 'Link Disalin' : 'Salin Link'}
            </button>
            <a href={`https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage)}`} className="btn btn-primary" target="_blank" rel="noopener noreferrer">
              Buka WhatsApp Mitra
            </a>
          </>
        ) : (
          <button type="button" className="btn btn-primary" disabled={!phone || loading} onClick={() => void createLink()}>
            {loading ? 'Membuat Link…' : 'Buat Link Reset'}
          </button>
        )}
      </div>
    </dialog>
  );
}
