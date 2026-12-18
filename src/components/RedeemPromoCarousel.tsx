'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { FiCheck, FiChevronLeft, FiChevronRight, FiCopy, FiPause, FiPlay, FiTag } from 'react-icons/fi';
import { useLocale } from '@/lib/locale-context';
import type { FeaturedRedeemPromo, RedeemPromo } from '@/lib/public-redeem-promos';
import { usePromoRotation } from '@/lib/usePromoRotation';
import styles from './RedeemPromoCarousel.module.css';

const PromoPopup = dynamic(() => import('./PromoPopup'), { ssr: false });

export default function RedeemPromoCarousel({ popupReady, className }: { popupReady: boolean; className: string }) {
  const [campaigns, setCampaigns] = useState<RedeemPromo[]>([]);
  const [featured, setFeatured] = useState<FeaturedRedeemPromo[]>([]);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;

    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch('/api/public/discounts/featured', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted || !Array.isArray(data.campaigns)) return;

        setCampaigns(data.campaigns);
        setFeatured(Array.isArray(data.featured_campaigns) ? data.featured_campaigns : (data.campaign ? [data.campaign] : []));
      } catch {
        // Keep the last list on a temporary network error. Its expiry timers still apply.
      } finally {
        loading = false;
      }
    }

    void refresh();
    const poll = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  useEffect(() => {
    const nextExpiry = Math.min(...campaigns.map(campaign => Date.parse(campaign.valid_until)));
    if (!Number.isFinite(nextExpiry)) return;

    const timer = window.setTimeout(() => {
      const now = Date.now();
      setCampaigns(current => current.filter(campaign => Date.parse(campaign.valid_until) > now));
    }, Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now()) + 10));
    return () => window.clearTimeout(timer);
  }, [campaigns]);

  const activeIds = new Set(campaigns.map(campaign => campaign.id));
  const popupOffers = featured.filter(offer => activeIds.has(offer.id));

  return (
    <>
      {popupReady && !dismissed && popupOffers.length > 0 && (
        <PromoPopup campaigns={popupOffers} onDismiss={() => setDismissed(true)} />
      )}
      {campaigns.length > 0 && <Carousel campaigns={campaigns} className={className} />}
    </>
  );
}

function Carousel({ campaigns, className }: { campaigns: RedeemPromo[]; className: string }) {
  const { t, formatPrice } = useLocale();
  const [copiedCode, setCopiedCode] = useState('');
  const [copyError, setCopyError] = useState(false);
  const count = campaigns.length;
  const { position, rotating, paused, reducedMotion, move, togglePause, interactionProps } = usePromoRotation(count);
  const campaign = campaigns[position];
  const copied = campaign.code === copiedCode;

  useEffect(() => {
    if (!copiedCode && !copyError) return;
    const timer = window.setTimeout(() => {
      setCopiedCode('');
      setCopyError(false);
    }, 2_000);
    return () => window.clearTimeout(timer);
  }, [copiedCode, copyError]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(campaign.code);
      setCopiedCode(campaign.code);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }

  const discount = campaign.discount_type === 'percentage'
    ? `${campaign.discount_value}%`
    : t(campaign.fixed_discount_mode === 'per_order' ? 'redeem_per_order' : 'redeem_per_item', {
        amount: formatPrice(campaign.discount_value),
      });

  return (
    <section
      className={`${styles.carousel} ${className}`}
      aria-label={t('redeem_promos')}
      {...interactionProps}
    >
      <span className={styles.icon}><FiTag aria-hidden="true" /></span>
      <div className={styles.message} aria-live={rotating ? 'off' : 'polite'}>
        <div key={campaign.id} className={count > 1 ? styles.slide : undefined}>
          <div className={styles.offer}>
            <strong>{t('redeem_discount', { discount })}</strong>
            <span className={styles.code}>{campaign.code}</span>
          </div>
          <div className={styles.details}>
            <span>{campaign.product_name || t('redeem_all_products')}</span>
            {campaign.min_quantity > 1 && <span>{t('redeem_minimum', { count: campaign.min_quantity })}</span>}
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.copy} onClick={() => void copyCode()}>
          {copied ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
          {t(copied ? 'redeem_copied' : 'redeem_copy')}
        </button>
        {count > 1 && (
          <div className={styles.controls}>
            <button type="button" aria-label={t('redeem_previous')} onClick={() => move(-1)}>
              <FiChevronLeft aria-hidden="true" />
            </button>
            <span className={styles.position}>{position + 1}/{count}</span>
            <button type="button" aria-label={t('redeem_next')} onClick={() => move(1)}>
              <FiChevronRight aria-hidden="true" />
            </button>
            {!reducedMotion && (
              <button type="button" aria-label={t(paused ? 'redeem_play' : 'redeem_pause')} onClick={togglePause}>
                {paused ? <FiPlay aria-hidden="true" /> : <FiPause aria-hidden="true" />}
              </button>
            )}
          </div>
        )}
      </div>
      <span className={copyError ? styles.copyError : styles.feedback} role="status">
        {copyError ? t('redeem_copy_error') : copied ? t('redeem_copied') : ''}
      </span>
    </section>
  );
}
