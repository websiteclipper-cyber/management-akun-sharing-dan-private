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
  let featured: {
    summary: RedeemPromo;
    product: FeaturedRedeemPromo['product'];
    productId: number;
    validFrom: string;
  } | undefined;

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

      if (!featured && product && row.product_id !== null) {
        featured = {
          summary,
          product: { name: product.name, price: Number(product.price), platform_name: product.platform_name },
          productId: row.product_id,
          validFrom: row.valid_from,
        };
      }
    }
    if (rows.length < PAGE_SIZE) break;
  }

  if (!featured) return { campaign: null, campaigns };
  const { summary, product, productId, validFrom } = featured;

  const { data: promo, error: promoError } = await supabase
    .from('promos')
    .select('promo_price')
    .eq('product_id', productId)
    .eq('is_active', true)
    .lte('start_date', now)
    .gte('end_date', now)
    .abortSignal(signal)
    .maybeSingle();
  if (promoError) return { campaign: null, campaigns };

  const unitPrice = promo ? Number(promo.promo_price) : product.price;
  const totalBasePrice = unitPrice * summary.min_quantity;
  const calculation = calculateCampaignDiscount(summary, totalBasePrice, summary.min_quantity);
  const campaign: FeaturedRedeemPromo = {
    ...summary,
    valid_from: validFrom,
    product,
    original_price: totalBasePrice,
    final_price: calculation.finalPrice,
    discount_amount: calculation.discountAmount,
  };
  return { campaign, campaigns };
}

const getFeaturedCampaigns = unstable_cache(queryFeaturedCampaigns, ['public-featured-campaigns'], {
  revalidate: 30,
});

export async function GET() {
  try {
    const { campaign, campaigns } = await getFeaturedCampaigns();
    const now = Date.now();
    return NextResponse.json({
      campaign: campaign && Date.parse(campaign.valid_until) > now ? campaign : null,
      campaigns: campaigns.filter(item => Date.parse(item.valid_until) > now),
    });
  } catch {
    return NextResponse.json({ campaign: null }, { status: 200 });
  }
}
