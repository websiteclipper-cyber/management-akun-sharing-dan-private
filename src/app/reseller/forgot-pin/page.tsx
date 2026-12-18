import Link from 'next/link';
import { FiArrowLeft, FiKey, FiMessageCircle } from 'react-icons/fi';
import { normalizeWhatsAppPhone } from '@/lib/phone';
import { DEFAULT_SUPPORT_WHATSAPP, getPublicSettings } from '@/lib/public-home-data';
import styles from '../reseller-flow.module.css';

export default async function ForgotPinPage() {
  const settings = await getPublicSettings();
  const phone = normalizeWhatsAppPhone(settings.support_whatsapp?.trim() || DEFAULT_SUPPORT_WHATSAPP);
  const message = 'Halo Admin PastiPremium, saya lupa PIN mitra dan ingin meminta link reset. Kode referral saya: ';

  return (
    <main className={styles.authPage}>
      <Link href="/" className={styles.authBrand}><span>PP</span> PastiPremium</Link>
      <section className={`${styles.authCard} ${styles.pinRecoveryCard}`} aria-labelledby="forgot-pin-title">
        <div className={styles.pinIcon}><FiKey aria-hidden="true" /></div>
        <h1 id="forgot-pin-title">Lupa PIN Mitra</h1>
        <p>Chat admin dari WhatsApp yang terdaftar dan sertakan kode referral. Setelah verifikasi, admin akan mengirim link untuk membuat PIN baru.</p>
        {phone ? (
          <a
            href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`}
            className={`btn btn-primary btn-lg ${styles.fullButton} ${styles.pinAction}`}
            rel="noreferrer"
          >
            <FiMessageCircle aria-hidden="true" /> Hubungi Admin
          </a>
        ) : (
          <p className={styles.error} role="status">Nomor WhatsApp admin belum tersedia. Silakan coba lagi nanti.</p>
        )}
        <Link href="/reseller/login" className={styles.pinBack}>
          <FiArrowLeft aria-hidden="true" /> Kembali ke Login
        </Link>
      </section>
    </main>
  );
}
