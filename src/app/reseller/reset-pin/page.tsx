import type { Metadata } from 'next';
import Link from 'next/link';
import { FiKey } from 'react-icons/fi';
import styles from '../reseller-flow.module.css';
import ResetPinForm from './ResetPinForm';

export const metadata: Metadata = {
  title: 'Buat PIN Baru | PastiPremium',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function ResetPinPage() {
  return (
    <main className={styles.authPage}>
      <Link href="/" className={styles.authBrand}><span>PP</span> PastiPremium</Link>
      <section className={`${styles.authCard} ${styles.pinRecoveryCard}`} aria-labelledby="reset-pin-title">
        <div className={styles.pinIcon}><FiKey aria-hidden="true" /></div>
        <h1 id="reset-pin-title">Buat PIN Baru</h1>
        <ResetPinForm />
      </section>
    </main>
  );
}
