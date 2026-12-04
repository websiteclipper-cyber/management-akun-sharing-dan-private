'use client';

import { useEffect, useRef, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale } from '@/lib/locale-context';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import type { Session } from '@supabase/supabase-js';
import { FcGoogle } from 'react-icons/fc';
import { FiCheck, FiLock, FiPackage, FiShield } from 'react-icons/fi';
import styles from '../buyer-flow.module.css';

const BUYER_LOGIN_REDIRECT_KEY = 'buyer_login_redirect';
const LOGIN_REQUEST_TIMEOUT_MS = 15_000;

type LoginAction = 'google' | 'session' | 'email' | 'profile';

function safeInternalRedirect(value: string | null): string {
  return value?.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}

export default function BuyerLoginPageWrapper() {
  return (
    <Suspense fallback={<div className="public-layout"><div className="loading-page"><div className="loading-spinner" /></div></div>}>
      <BuyerLoginPage />
    </Suspense>
  );
}

function BuyerLoginPage() {
  const { t } = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirect = safeInternalRedirect(searchParams.get('redirect'));
  const [pendingAction, setPendingAction] = useState<LoginAction | null>(null);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [canRetrySession, setCanRetrySession] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState(() => searchParams.get('error_description') || '');
  const [profileRequired, setProfileRequired] = useState(false);
  const [verifiedAccessToken, setVerifiedAccessToken] = useState('');
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const exchangedAccessTokenRef = useRef('');
  const loading = pendingAction !== null;

  useEffect(() => {
    let cancelled = false;
    const pendingTimers = new Set<number>();
    const controller = new AbortController();

    function getRedirectAfterLogin() {
      const storedRedirect = sessionStorage.getItem(BUYER_LOGIN_REDIRECT_KEY);
      return safeInternalRedirect(searchParams.get('redirect') || storedRedirect);
    }

    async function exchangeVerifiedSession(session: Session) {
      if (cancelled || !session.access_token) return;
      if (exchangedAccessTokenRef.current === session.access_token) return;
      exchangedAccessTokenRef.current = session.access_token;

      setPendingAction('session');
      setCanRetrySession(false);
      try {
        const response = await fetch('/api/buyer/auth/exchange', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${session.access_token}` },
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(LOGIN_REQUEST_TIMEOUT_MS)]),
        });
        const data = await response.json();
        if (cancelled || exchangedAccessTokenRef.current !== session.access_token) return;

        if (response.ok && data.needs_profile) {
          setVerifiedAccessToken(session.access_token);
          setEmail(data.email || session.user.email || '');
          setProfileName(data.profile?.name || '');
          setProfilePhone(data.profile?.phone || '');
          setProfileRequired(true);
          setError('');
          setPendingAction(null);
          return;
        }
        if (!response.ok || !data.token || !data.buyer) {
          setError(data.error || 'Gagal memverifikasi akun buyer.');
          setCanRetrySession(response.status >= 500);
          setPendingAction(null);
          return;
        }

        localStorage.setItem('buyer_token', data.token);
        localStorage.setItem('buyer_session', JSON.stringify(data.buyer));
        const destination = getRedirectAfterLogin();
        sessionStorage.removeItem(BUYER_LOGIN_REDIRECT_KEY);
        setPendingAction(null);
        router.replace(destination);
      } catch {
        if (cancelled || exchangedAccessTokenRef.current !== session.access_token) return;
        setError('Verifikasi sesi terhenti. Coba lagi untuk melanjutkan login.');
        setCanRetrySession(true);
        setPendingAction(null);
      }
    }

    // OAuth redirects are processed asynchronously by the Supabase client.
    // Listen for the completed session so a slow callback cannot be missed.
    let unsubscribe: (() => void) | undefined;
    let callbackTimer: number | undefined;
    function reportSessionError() {
      if (!cancelled) setError('Sesi login belum bisa dibaca. Silakan coba masuk lagi.');
    }

    try {
      const callback = new URLSearchParams(window.location.hash.slice(1));
      const hasCallbackSession = callback.has('access_token') || searchParams.has('code');
      if (callback.has('error') || searchParams.has('error')) {
        void Promise.resolve().then(() => {
          if (!cancelled) setError('Login Google dibatalkan atau gagal. Silakan coba lagi.');
        });
      } else if (hasCallbackSession) {
        callbackTimer = window.setTimeout(reportSessionError, LOGIN_REQUEST_TIMEOUT_MS);
      }

      const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
        if (!session) return;
        window.clearTimeout(callbackTimer);
        const timer = window.setTimeout(() => {
          pendingTimers.delete(timer);
          void exchangeVerifiedSession(session);
        }, 0);
        pendingTimers.add(timer);
      });
      unsubscribe = () => authListener.subscription.unsubscribe();

      void supabase.auth.getSession().then(({ data, error: sessionError }) => {
        if (cancelled) return;
        window.clearTimeout(callbackTimer);
        if (sessionError || (!data.session && hasCallbackSession)) {
          reportSessionError();
        } else if (data.session) {
          void exchangeVerifiedSession(data.session);
        }
      }).catch(reportSessionError);
    } catch {
      reportSessionError();
    }

    return () => {
      cancelled = true;
      controller.abort();
      exchangedAccessTokenRef.current = '';
      unsubscribe?.();
      window.clearTimeout(callbackTimer);
      pendingTimers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [router, searchParams, sessionAttempt]);

  async function handleGoogleLogin() {
    setPendingAction('google');
    setError('');
    setCanRetrySession(false);

    try {
      const response = await fetch('/api/buyer/auth/google', {
        method: 'POST',
        signal: AbortSignal.timeout(LOGIN_REQUEST_TIMEOUT_MS),
      });
      const data = await response.json();
      if (!response.ok || typeof data.url !== 'string') {
        setError(data.error || 'Tidak dapat membuka login Google. Silakan coba lagi.');
        return;
      }
      const destination = searchParams.get('redirect') || sessionStorage.getItem(BUYER_LOGIN_REDIRECT_KEY);
      sessionStorage.setItem(BUYER_LOGIN_REDIRECT_KEY, safeInternalRedirect(destination));
      window.location.assign(data.url);
    } catch {
      setError('Tidak dapat membuka login Google. Silakan coba lagi.');
    } finally {
      setPendingAction(action => action === 'google' ? null : action);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setPendingAction('email');
    setError('');

    try {
      const res = await fetch('/api/buyer/auth/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, redirect }),
        signal: AbortSignal.timeout(LOGIN_REQUEST_TIMEOUT_MS),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || t('login_error'));
        return;
      }

      setError(data.message || 'Link masuk telah dikirim. Cek inbox email Anda.');
    } catch {
      setError(t('login_error_generic'));
    } finally {
      setPendingAction(null);
    }
  }

  async function handleCompleteProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!verifiedAccessToken) return;
    setPendingAction('profile');
    setError('');

    try {
      const response = await fetch('/api/buyer/auth/complete-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${verifiedAccessToken}`,
        },
        body: JSON.stringify({ name: profileName, phone: profilePhone }),
        signal: AbortSignal.timeout(LOGIN_REQUEST_TIMEOUT_MS),
      });
      const data = await response.json();
      if (!response.ok || !data.token) {
        setError(data.error || 'Gagal menyimpan profil buyer.');
        return;
      }

      localStorage.setItem('buyer_token', data.token);
      localStorage.setItem('buyer_session', JSON.stringify(data.buyer));
      const storedRedirect = sessionStorage.getItem(BUYER_LOGIN_REDIRECT_KEY);
      sessionStorage.removeItem(BUYER_LOGIN_REDIRECT_KEY);
      router.replace(safeInternalRedirect(searchParams.get('redirect') || storedRedirect));
    } catch {
      setError('Terjadi kesalahan jaringan. Silakan coba lagi.');
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <div className={`public-layout ${styles.page}`}>
      <header className={`public-header ${styles.header}`}>
        <Link href="/" className={`brand ${styles.brand}`}><span>PP</span> PastiPremium</Link>
      </header>

      <div className={styles.authLayout}>
        <aside className={styles.authStory}>
          <span className={styles.eyebrow}>PORTAL PEMBELI</span>
          <h1>Semua pesanan premium dalam satu tempat.</h1>
          <p>Masuk untuk memantau status, menerima detail akun, mengunduh invoice, dan menggunakan layanan garansi.</p>
          <div className={styles.benefitList}>
            <div><span><FiPackage aria-hidden="true" /></span><p><strong>Pantau pesanan</strong><small>Status diperbarui secara otomatis</small></p></div>
            <div><span><FiLock aria-hidden="true" /></span><p><strong>Akses aman</strong><small>Masuk melalui Google atau link email</small></p></div>
            <div><span><FiShield aria-hidden="true" /></span><p><strong>Bantuan & garansi</strong><small>Penanganan mudah langsung dari pesanan</small></p></div>
          </div>
        </aside>

        <div className={`order-form-card ${styles.authCard}`}>
          <div className={styles.authIntro} style={{ textAlign: 'center', marginBottom: '32px' }}>
            <div className={styles.authIcon}><FiCheck aria-hidden="true" /></div>
            <h2 style={{ marginBottom: '8px' }}>{t('login_title')}</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
              {t('login_subtitle')}
            </p>
          </div>

          {error && <div className="login-error" role="status">{error}</div>}
          {pendingAction === 'session' && <p role="status">Memverifikasi sesi login…</p>}
          {canRetrySession && (
            <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => {
              setError('');
              setCanRetrySession(false);
              setSessionAttempt(attempt => attempt + 1);
            }}>
              Coba verifikasi lagi
            </button>
          )}

          {profileRequired ? (
            <form onSubmit={handleCompleteProfile}>
              <div className="form-group">
                <label className="form-label">Email terverifikasi</label>
                <input className="form-input" type="email" value={email} disabled />
              </div>
              <div className="form-group">
                <label className="form-label">Nama lengkap</label>
                <input
                  className="form-input"
                  type="text"
                  value={profileName}
                  onChange={e => setProfileName(e.target.value)}
                  placeholder="Nama lengkap"
                  minLength={2}
                  maxLength={100}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">Nomor WhatsApp</label>
                <input
                  className="form-input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={profilePhone}
                  onChange={e => setProfilePhone(e.target.value)}
                  placeholder="Contoh: 0812... atau +6012..."
                  required
                />
                <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Nomor luar Indonesia wajib memakai kode negara. Nomor ini digunakan admin untuk menghubungi Anda terkait pesanan.
                </p>
              </div>
              <button
                type="submit"
                className={`btn btn-primary btn-lg ${styles.primaryAction}`}
                style={{ width: '100%', justifyContent: 'center' }}
                disabled={loading}
              >
                {pendingAction === 'profile' ? <span className="loading-spinner" /> : 'Simpan profil & lanjutkan'}
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                className={`btn btn-lg ${styles.googleAction}`}
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  gap: '10px',
                  background: '#fff',
                  color: '#1f2937',
                  border: '1px solid #d1d5db',
                  boxShadow: '0 1px 2px rgba(0, 0, 0, 0.06)',
                }}
                disabled={loading}
                onClick={() => void handleGoogleLogin()}
              >
                {pendingAction === 'google' ? <span className="loading-spinner" /> : <FcGoogle style={{ fontSize: '1.35rem' }} />}
                <span>Lanjutkan dengan Google</span>
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '22px 0' }}>
                <div style={{ height: '1px', flex: 1, background: 'var(--border-primary)' }} />
                <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>atau lewat email</span>
                <div style={{ height: '1px', flex: 1, background: 'var(--border-primary)' }} />
              </div>

              <form onSubmit={handleLogin}>
                <div className="form-group">
                  <label className="form-label">Email pembelian</label>
                  <input
                    className="form-input"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="email@contoh.com"
                    required
                  />
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                    Kami akan mengirim link masuk aman ke email ini.
                  </p>
                </div>
                <button
                  type="submit"
                  className={`btn btn-primary btn-lg ${styles.primaryAction}`}
                  style={{ width: '100%', justifyContent: 'center' }}
                  disabled={loading}
                >
                  {pendingAction === 'email' ? <span className="loading-spinner" /> : 'Kirim link masuk'}
                </button>
              </form>
            </>
          )}

          <div className={styles.safeNote} style={{ textAlign: 'center', marginTop: '20px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            <FiLock aria-hidden="true" />
            {t('login_safe')}
          </div>
        </div>
      </div>
    </div>
  );
}
