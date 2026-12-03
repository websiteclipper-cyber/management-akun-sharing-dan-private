'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { AdminOrderCredential } from '@/lib/assignmentCredentials';

export default function OrderCredentialsEditor({ orderId }: { orderId: number }) {
  const [accounts, setAccounts] = useState<AdminOrderCredential[]>([]);
  const [selectedId, setSelectedId] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [removeTwoFactor, setRemoveTwoFactor] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const account = accounts.find(item => item.id === selectedId) ?? accounts[0];

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(`/api/admin/orders/credentials?orderId=${orderId}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('admin_token') || ''}` },
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Akun pesanan gagal dimuat.');
        if (!controller.signal.aborted) setAccounts(data.accounts);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Akun pesanan gagal dimuat.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [orderId, refresh]);

  function reload() {
    setAccounts([]);
    setError('');
    setNotice('');
    setRemoveTwoFactor(false);
    setLoading(true);
    setRefresh(value => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || saving) return;

    const form = new FormData(event.currentTarget);
    const identifier = String(form.get('accountIdentifier') ?? '').trim();
    const accountIdentifier = identifier === account.accountIdentifier ? undefined : identifier;
    const password = String(form.get('password') ?? '') || undefined;
    const twoFactor = removeTwoFactor ? null : String(form.get('twoFactor') ?? '').trim() || undefined;
    setNotice('');
    if (accountIdentifier === undefined && password === undefined && twoFactor === undefined) {
      setError('Belum ada perubahan untuk disimpan.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/admin/orders/credentials', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('admin_token') || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ orderId, assignmentId: account.id, expectedUpdatedAt: account.updatedAt, accountIdentifier, password, twoFactor }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Perubahan akun gagal disimpan.');
      setAccounts(previous => previous.map(item => item.id === account.id ? data.account : item));
      setRemoveTwoFactor(false);
      setNotice('Perubahan tersimpan. Buyer bisa melihat detail baru setelah memuat ulang pesanannya.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Perubahan akun gagal disimpan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="order-credentials-title" style={{ marginTop: '24px', borderTop: '1px solid var(--border-primary)', paddingTop: '16px' }}>
      <h4 id="order-credentials-title" style={{ marginBottom: '12px' }}>Edit Akun Pesanan</h4>
      {loading ? <p role="status">Memuat akun pesanan...</p> : account ? (
        <>
          {accounts.length > 1 && (
            <label className="form-group form-label">
              Pilih akun
              <select className="form-select" value={account.id} disabled={saving} onChange={event => {
                setSelectedId(Number(event.target.value));
                setRemoveTwoFactor(false);
                setNotice('');
                setError('');
              }}>
                {accounts.map((item, index) => <option key={item.id} value={item.id}>Akun {index + 1} · {item.accountIdentifier}</option>)}
              </select>
            </label>
          )}
          <form key={`${account.id}:${account.updatedAt}`} onSubmit={save} autoComplete="off">
            <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <label className="form-group form-label">
                Email atau username akun
                <input className="form-input" name="accountIdentifier" defaultValue={account.accountIdentifier} maxLength={4096} required />
              </label>
              <label className="form-group form-label">
                Password baru
                <input className="form-input" name="password" type="password" autoComplete="new-password" maxLength={4096} placeholder="Kosongkan untuk memakai password saat ini" />
              </label>
              <label className="form-group form-label" style={{ marginBottom: '8px' }}>
                Kode 2FA.live baru
                <input className="form-input" name="twoFactor" type="password" autoComplete="off" maxLength={4096} disabled={removeTwoFactor} placeholder={account.hasTwoFactor ? 'Kosongkan untuk memakai 2FA saat ini' : 'Opsional'} />
              </label>
              {account.hasTwoFactor && (
                <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input type="checkbox" checked={removeTwoFactor} onChange={event => setRemoveTwoFactor(event.target.checked)} />
                  Hapus 2FA dari pesanan ini
                </label>
              )}
              <button className="btn btn-primary btn-sm" type="submit" style={{ marginTop: '16px' }}>
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </fieldset>
          </form>
        </>
      ) : !error && <p>Belum ada akun aktif yang bisa diedit untuk pesanan ini.</p>}
      {error && !loading && (
        <div style={{ marginTop: '12px' }}>
          <p role="alert" style={{ color: 'var(--brand-danger)' }}>{error}</p>
          <button className="btn btn-secondary btn-sm" type="button" onClick={reload} disabled={saving}>Muat Ulang Akun</button>
        </div>
      )}
      {notice && <p role="status" style={{ marginTop: '12px', color: 'var(--brand-success)' }}>{notice}</p>}
    </section>
  );
}
