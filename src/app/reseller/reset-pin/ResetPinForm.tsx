'use client';

import { useState, useSyncExternalStore, type FormEvent } from 'react';
import Link from 'next/link';
import styles from '../reseller-flow.module.css';

function subscribeToFragment(change: () => void) {
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
}

function readToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
}

export default function ResetPinForm() {
  const token = useSyncExternalStore(subscribeToFragment, readToken, () => null);
  const [completedToken, setCompletedToken] = useState('');

  if (!token && completedToken) {
    return (
      <>
        <p role="status">PIN berhasil diganti. Silakan masuk kembali dengan PIN baru Anda.</p>
        <Link href="/reseller/login" className={`btn btn-primary btn-lg ${styles.fullButton} ${styles.pinAction}`}>Kembali ke Login</Link>
      </>
    );
  }

  if (token === null) return <p role="status">Memuat halaman reset…</p>;
  if (!/^[0-9a-f]{64}$/.test(token)) return <InvalidLink />;

  return <PinFields key={token} token={token} onSuccess={() => {
    if (readToken() !== token) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    setCompletedToken(token);
  }} />;
}

function InvalidLink() {
  return (
    <>
      <div className={styles.error} role="alert">Link reset tidak berlaku atau sudah digunakan.</div>
      <Link href="/reseller/forgot-pin" className={`btn btn-primary btn-lg ${styles.fullButton} ${styles.pinAction}`}>Minta Link Baru</Link>
    </>
  );
}

function PinFields({ token, onSuccess }: { token: string; onSuccess: () => void }) {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [invalidLink, setInvalidLink] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const pin = form.get('pin');
    if (pin !== form.get('confirm_pin')) {
      setError('Konfirmasi PIN belum sama dengan PIN baru.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      const response = await fetch('/api/reseller/auth/reset-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, new_pin: pin }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 410) setInvalidLink(true);
        setError(result.error || 'PIN belum bisa disimpan. Silakan coba lagi.');
        return;
      }

      onSuccess();
    } catch {
      setError('Koneksi terputus. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  }

  if (invalidLink) return <InvalidLink />;

  return (
    <>
      <p>Masukkan 6 angka untuk PIN baru Anda.</p>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="new-reseller-pin">PIN Baru</label>
          <input className="form-input" id="new-reseller-pin" name="pin" type="password"
            inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" minLength={6} maxLength={6} required />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="confirm-reseller-pin">Konfirmasi PIN Baru</label>
          <input className="form-input" id="confirm-reseller-pin" name="confirm_pin" type="password"
            inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" minLength={6} maxLength={6} required />
        </div>
        <button type="submit" className={`btn btn-primary btn-lg ${styles.fullButton} ${styles.pinAction}`} disabled={loading}>
          {loading ? 'Menyimpan…' : 'Simpan PIN Baru'}
        </button>
      </form>
    </>
  );
}
