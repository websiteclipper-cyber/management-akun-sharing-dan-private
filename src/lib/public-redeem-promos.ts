import type { DiscountType, FixedDiscountMode } from './discount-pricing';

export interface RedeemPromo {
  id: string;
  code: string;
  discount_type: DiscountType;
  discount_value: number;
  min_quantity: number;
  fixed_discount_mode: FixedDiscountMode;
  product_name: string | null;
  valid_until: string;
}

export interface FeaturedRedeemPromo extends RedeemPromo {
  valid_from: string;
  product: { name: string; price: number; platform_name: string };
  original_price: number;
  final_price: number;
  discount_amount: number;
}
