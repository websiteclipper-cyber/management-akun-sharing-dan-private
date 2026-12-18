import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import { calculateCampaignDiscount, getFixedDiscountMode, getMinimumQuantity } from '@/lib/discount-pricing';
import type { FeaturedRedeemPromo, RedeemPromo } from '@/lib/public-redeem-promos';
import { supabaseAdmin as supabase } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 100;

async function queryFeaturedCampaigns() {
  const now = new Date().toISOString();
  const signal = AbortSignal.timeout(5_000);
  const campaigns: RedeemPromo[] = [];
  const productOffers: {
    summary: RedeemPromo;
    product: FeaturedRedeemPromo['product'];
    productId: number;
    validFrom: string;
  }[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('discount_campaigns')
      .select('id, code, discount_type, discount_value, min_quantity, fixed_discount_mode, product_id, max_uses, current_uses, valid_from, valid_until, product:products(name, price, platform_name, status)')
      .eq('is_active', true)
      .lte('valid_from', now)
      .gt('valid_until', now)
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + PAGE_SIZE - 1)
      .abortSignal(signal);

    if (error) throw error;
    const rows = data || [];
    for (const row of rows) {
      if (row.max_uses !== null && Number(row.current_uses) >= Number(row.max_uses)) continue;

      const product = Array.isArray(row.product) ? row.product[0] : row.product;
      if (row.product_id !== null && product?.status !== 'active') continue;

      const summary: RedeemPromo = {
        id: row.id,
        code: row.code,
        discount_type: row.discount_type,
        discount_value: Number(row.discount_value),
        min_quantity: getMinimumQuantity(row),
        fixed_discount_mode: getFixedDiscountMode(row),
        product_name: product?.name ?? null,
        valid_until: row.valid_until,
      };
      campaigns.push(summary);

      if (product && row.product_id !== null) {
        productOffers.push({
          summary,
          product: { name: product.name, price: Number(product.price), platform_name: product.platform_name },
          productId: row.product_id,
          validFrom: row.valid_from,
        });
      }
    }
    if (rows.length < PAGE_SIZE) break;
  }

  const productIds = Array.from(new Set(productOffers.map(offer => offer.productId)));
  const salePrices = new Map<number, number | null>();
  for (let start = 0; start < productIds.length; start += PAGE_SIZE) {
    const ids = productIds.slice(start, start + PAGE_SIZE);
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('promos')
        .select('product_id, promo_price')
        .in('product_id', ids)
        .eq('is_active', true)
        .lte('start_date', now)
        .gte('end_date', now)
        .order('id')
        .range(offset, offset + PAGE_SIZE - 1)
        .abortSignal(signal);
      if (error) return { campaigns, featuredCampaigns: [] };

      const rows = data || [];
      for (const row of rows) {
        // Checkout uses the normal price when overlapping sales prevent a unique match.
        salePrices.set(row.product_id, salePrices.has(row.product_id) ? null : Number(row.promo_price));
      }
      if (rows.length < PAGE_SIZE) break;
    }
  }

  const featuredCampaigns = productOffers.map(({ summary, product, productId, validFrom }): FeaturedRedeemPromo => {
    const unitPrice = salePrices.get(productId) ?? product.price;
    const totalBasePrice = unitPrice * summary.min_quantity;
    const calculation = calculateCampaignDiscount(summary, totalBasePrice, summary.min_quantity);
    return {
      ...summary,
      valid_from: validFrom,
      product,
      original_price: totalBasePrice,
      final_price: calculation.finalPrice,
      discount_amount: calculation.discountAmount,
    };
  });
  return { campaigns, featuredCampaigns };
}

const getFeaturedCampaigns = unstable_cache(queryFeaturedCampaigns, ['public-popup-campaigns'], {
  revalidate: 30,
});

export async function GET() {
  try {
    const { campaigns, featuredCampaigns } = await getFeaturedCampaigns();
    const now = Date.now();
    const activeFeatured = featuredCampaigns.filter(item => Date.parse(item.valid_until) > now);
    return NextResponse.json({
      campaign: activeFeatured[0] ?? null,
      featured_campaigns: activeFeatured,
      campaigns: campaigns.filter(item => Date.parse(item.valid_until) > now),
    });
  } catch {
    return NextResponse.json({ campaign: null }, { status: 200 });
  }
}
