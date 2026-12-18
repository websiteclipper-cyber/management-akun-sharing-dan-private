import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin as supabase } from '@/lib/supabase';
import { sendTelegramNotification } from '@/lib/telegram';
import { getBuyerAccessFromRequest, verifyToken } from '@/lib/auth';
import { BUYER_BAN_MESSAGE, isBuyerBannedStatus } from '@/lib/buyerBan';
import {
  calculateCampaignDiscount,
  getDiscountBuyerLimitMessage,
  getMinimumQuantity,
  normalizeOrderQuantity,
} from '@/lib/discount-pricing';
import { consumePublicRateLimit, readJsonBody } from '@/lib/publicApiSecurity';
import type { DiscountCampaign, Order } from '@/lib/types';

type CheckoutOrder = Pick<Order, 'id' | 'order_number' | 'payment_status' | 'order_status' | 'total_amount' | 'discount_amount'>;

type DiscountCheckoutResult =
  | { status: 'created' | 'reused'; order: CheckoutOrder }
  | { status: 'pending'; order_number: string }
  | { status: 'buyer_limit'; limit: number }
  | { status: 'quota' | 'terms_changed' };

export async function POST(request: NextRequest) {
  try {
    const buyerAccess = await getBuyerAccessFromRequest(request);
    if (!buyerAccess) {
      return NextResponse.json({ error: 'Silakan login kembali sebelum membuat pesanan.' }, { status: 401 });
    }
    if (isBuyerBannedStatus(buyerAccess.status)) {
      return NextResponse.json(
        { banned: true, error: BUYER_BAN_MESSAGE },
        { status: 403 },
      );
    }
    if (buyerAccess.status !== 'active') {
      return NextResponse.json({ error: 'Akun buyer tidak aktif.' }, { status: 403 });
    }

    const buyer = buyerAccess.buyer;
    const rateLimit = await consumePublicRateLimit(request, 'order-create', {
      maxRequests: 15,
      windowSeconds: 600,
      subject: String(buyer.id),
    });
    if (rateLimit.limited) {
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan membuat pesanan.' },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      );
    }

    const { product_id, ref_code, discount_code, quantity: rawQty, reseller_token } = await readJsonBody<{
      product_id?: number;
      ref_code?: string;
      discount_code?: string;
      quantity?: unknown;
      reseller_token?: string;
    }>(request);
    const quantity = normalizeOrderQuantity(rawQty);

    if (!product_id) {
      return NextResponse.json({ error: 'Data tidak lengkap' }, { status: 400 });
    }

    // Get product
    const { data: product, error: prodError } = await supabase
      .from('products')
      .select('*')
      .eq('id', product_id)
      .eq('status', 'active')
      .single();

    if (prodError || !product) {
      return NextResponse.json({ error: 'Produk tidak ditemukan' }, { status: 404 });
    }

    if (!buyer.name || !buyer.phone || !buyer.email) {
      return NextResponse.json({ error: 'Profil buyer belum lengkap.' }, { status: 403 });
    }

    // ===== CHECK IF BUYER IS A NEWCOMER (first-time buyer) =====
    let isNewcomer = false;
    const { count: paidOrderCount } = await supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('buyer_id', buyer.id)
      .eq('payment_status', 'paid');

    if (paidOrderCount === 0 || paidOrderCount === null) {
      isNewcomer = true;
    }

    // ===== ANTI ABUSE: LEVEL 2 (IP ADDRESS) =====
    const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || '';
    if (isNewcomer && clientIp) {
      // Safely check orders by IP (ignores if column doesn't exist yet to prevent crashes)
      const { count: ipOrderCount, error: ipError } = await supabase
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('client_ip', clientIp)
        .eq('payment_status', 'paid');
        
      if (!ipError && ipOrderCount && ipOrderCount > 0) {
        isNewcomer = false; // Block newcomer price! Suspected abuse.
        console.warn(`[Anti-Abuse] Blocked newcomer promo for IP ${clientIp}`);
      }
    }

    // Generate order number. A cryptographically random 8-hex suffix (4 billion
    // values per day) replaces the old Math.random()*10000 (only 10k/day), whose
    // same-day collisions could make a valid order code fail to look up.
    const date = new Date();
    const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
    const orderNumber = `ORD-${dateStr}-${rand}`;

    // Look up reseller by ref_code
    let resellerId = null;
    let reseller = null;
    if (ref_code) {
      const { data: resellerData } = await supabase
        .from('resellers')
        .select('*')
        .eq('ref_code', ref_code.toUpperCase())
        .eq('status', 'active')
        .single();
      if (resellerData) {
        // ===== ANTI SELF-REFERRAL (Multi-Layer) =====
        let isSelfReferral = false;
        let detectionMethod = '';

        const cleanBuyerPhone = (buyer.phone || '').replace(/[^0-9]/g, '');
        const cleanResellerPhone = (resellerData.phone || '').replace(/[^0-9]/g, '');
        
        // Level 1: Phone Match
        if (cleanBuyerPhone && cleanResellerPhone && cleanBuyerPhone === cleanResellerPhone) {
          isSelfReferral = true;
          detectionMethod = 'Pencocokan Nomor HP (Level 1)';
        }

        // Level 2: Session/Token Match
        if (!isSelfReferral && reseller_token) {
          const sessionPayload = verifyToken(reseller_token);
          if (sessionPayload && sessionPayload.type === 'reseller' && String(sessionPayload.id) === String(resellerData.id)) {
            isSelfReferral = true;
            detectionMethod = 'Deteksi Browser Session (Level 2)';
          }
        }

        // Level 3: IP Address Match
        if (!isSelfReferral && clientIp && resellerData.last_login_ip === clientIp) {
          isSelfReferral = true;
          detectionMethod = 'Pencocokan IP Address (Level 3)';
        }

        if (isSelfReferral) {
          console.warn(`[Anti-Abuse] Blocked self-referral for reseller ${resellerData.name} (${cleanResellerPhone}). Method: ${detectionMethod}`);
          
          // Send Telegram notification
          sendTelegramNotification(
            `⚠️ <b>SELF-REFERRAL TERDETEKSI!</b>\n\n` +
            `<b>Reseller:</b> ${resellerData.name}\n` +
            `<b>Metode Deteksi:</b> ${detectionMethod}\n\n` +
            `Sistem mendeteksi reseller mencoba membeli produk menggunakan link referral miliknya sendiri.\n` +
            `<i>Komisi untuk order ini dibatalkan secara otomatis.</i>`
          );
          
          // Do NOT assign resellerId to this order
          resellerId = null;
          reseller = null;
        } else {
          resellerId = resellerData.id;
          reseller = resellerData;
        }
      }
    }

    const now = new Date().toISOString();

    // Check for active promo (sale price)
    const { data: promo } = await supabase
      .from('promos')
      .select('*')
      .eq('product_id', product.id)
      .eq('is_active', true)
      .lte('start_date', now)
      .gte('end_date', now)
      .maybeSingle();

    // Determine base prices
    const normalPrice = promo ? Number(promo.promo_price) : Number(product.price);
    let totalBasePrice = normalPrice * quantity;
    let usedNewcomerPrice = false;

    if (isNewcomer && product.newcomer_price !== null && product.newcomer_price !== undefined) {
      totalBasePrice = Number(product.newcomer_price) + (normalPrice * (quantity - 1));
      usedNewcomerPrice = true;
    }

    // ===== DISCOUNT CODE HANDLING =====
    let discountCampaign: DiscountCampaign | null = null;
    let discountAmount = 0;

    if (discount_code) {
      const trimmedCode = discount_code.toUpperCase().trim();

      // Validate discount campaign
      const { data: campaign } = await supabase
        .from('discount_campaigns')
        .select('*')
        .eq('code', trimmedCode)
        .eq('is_active', true)
        .lte('valid_from', now)
        .gte('valid_until', now)
        .maybeSingle();

      if (!campaign) {
        return NextResponse.json({ error: 'Kode diskon tidak valid atau sudah kadaluarsa' }, { status: 400 });
      }

      if (campaign.product_id && campaign.product_id !== product.id) {
        return NextResponse.json({ error: 'Kode diskon tidak berlaku untuk produk ini' }, { status: 400 });
      }

      const minQuantity = getMinimumQuantity(campaign);
      if (quantity < minQuantity) {
        return NextResponse.json({
          error: `Kode promo ini berlaku minimal pembelian ${minQuantity} item`,
        }, { status: 400 });
      }

      const calculation = calculateCampaignDiscount(campaign, totalBasePrice, quantity);
      discountAmount = calculation.discountAmount;
      discountCampaign = campaign;
    }

    const finalPrice = totalBasePrice - discountAmount;

    const orderData = {
      order_number: orderNumber,
      buyer_id: buyer.id,
      product_id: product.id,
      quantity,
      unit_price: usedNewcomerPrice && quantity === 1 ? Number(product.newcomer_price) : normalPrice,
      total_amount: finalPrice,
      payment_status: 'pending_payment',
      order_status: 'pending',
      reseller_id: resellerId,
      discount_campaign_id: discountCampaign?.id ?? null,
      discount_amount: discountAmount,
      client_ip: clientIp,
      created_at: now,
      updated_at: now,
    };

    function reuseOrder(order: CheckoutOrder) {
      return NextResponse.json({
        order_id: order.id,
        order_number: order.order_number,
        payment_status: order.payment_status,
        order_status: order.order_status,
        amount: order.total_amount,
        quantity,
        discount_amount: order.discount_amount,
        reused: true,
        is_newcomer: isNewcomer,
      });
    }

    let order: CheckoutOrder;
    if (discountCampaign) {
      const { data, error } = await supabase.rpc('create_order_with_discount', {
        p_order: orderData,
        p_terms: {
          code: discountCampaign.code,
          discount_type: discountCampaign.discount_type,
          discount_value: Number(discountCampaign.discount_value),
          min_quantity: discountCampaign.min_quantity,
          fixed_discount_mode: discountCampaign.fixed_discount_mode,
        },
      });
      if (error || !data) {
        return NextResponse.json({ error: 'Pesanan promo belum bisa dibuat. Silakan coba lagi.' }, { status: 503 });
      }

      const result = data as DiscountCheckoutResult;
      switch (result.status) {
        case 'created':
          order = result.order;
          break;
        case 'reused':
          return reuseOrder(result.order);
        case 'pending':
          return NextResponse.json({ error: `Kode ini sedang dipakai pada pesanan ${result.order_number}` }, { status: 400 });
        case 'buyer_limit':
          return NextResponse.json({ error: getDiscountBuyerLimitMessage(result.limit) }, { status: 400 });
        case 'quota':
          return NextResponse.json({ error: 'Kuota kode diskon sudah habis' }, { status: 400 });
        case 'terms_changed':
          return NextResponse.json({ error: 'Ketentuan kode promo berubah. Silakan terapkan ulang kode.' }, { status: 409 });
        default:
          throw new Error('Unexpected discount checkout result');
      }
    } else {
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const { data: pendingOrders } = await supabase
        .from('orders')
        .select('*')
        .eq('buyer_id', buyer.id)
        .eq('product_id', product.id)
        .eq('quantity', quantity)
        .eq('total_amount', finalPrice)
        .eq('payment_status', 'pending_payment')
        .is('discount_campaign_id', null)
        .gte('created_at', tenMinutesAgo)
        .order('created_at', { ascending: false })
        .limit(1);

      if (pendingOrders?.[0]) return reuseOrder(pendingOrders[0]);

      const { data, error } = await supabase.from('orders').insert(orderData).select().single();
      if (error) {
        return NextResponse.json({ error: 'Gagal membuat pesanan: ' + error.message }, { status: 500 });
      }
      order = data;
    }

    // Commission is recorded only after a signed KlikQRIS payment confirmation.
    // This prevents phantom commissions from unpaid or expired orders.

    // Send Telegram Notification
    const discountLabel = discountAmount > 0 ? `\n<b>Diskon:</b> -Rp ${discountAmount.toLocaleString('id-ID')}` : '';
    const newcomerLabel = usedNewcomerPrice ? `\n🆕 <b>Harga Buyer Baru</b> (1x)` : '';
    const qtyLabel = quantity > 1 ? `\n<b>Jumlah:</b> ${quantity}x` : '';
    sendTelegramNotification(
      `🛒 <b>PESANAN BARU! (Belum Bayar)</b>\n\n` +
      `<b>Order:</b> <code>${orderNumber}</code>\n` +
      `<b>Produk:</b> ${product.name}\n` +
      `<b>Harga:</b> Rp ${totalBasePrice.toLocaleString('id-ID')}` +
      qtyLabel +
      newcomerLabel +
      discountLabel +
      `\n<b>Total:</b> Rp ${finalPrice.toLocaleString('id-ID')}\n\n` +
      `<b>Buyer:</b> ${buyer.name}\n` +
      `<b>WA:</b> ${buyer.phone}` +
      (reseller ? `\n\n🤝 <b>Via Reseller:</b> ${reseller.name} (${reseller.ref_code})` : '')
    );

    return NextResponse.json({
      order_id: order.id,
      order_number: order.order_number,
      payment_status: order.payment_status,
      order_status: order.order_status,
      amount: order.total_amount,
      quantity: quantity,
      discount_amount: discountAmount,
      is_newcomer: isNewcomer,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'REQUEST_TOO_LARGE') {
      return NextResponse.json({ error: 'Request terlalu besar.' }, { status: 413 });
    }
    if (error instanceof Error && error.message === 'UNSUPPORTED_CONTENT_TYPE') {
      return NextResponse.json({ error: 'Content-Type harus application/json.' }, { status: 415 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
