export type PlanId = "starter" | "pro" | "enterprise";
export type BillingRegion = "US" | "IN" | "EU" | "UK";
export type CurrencyCode = "USD" | "INR" | "EUR" | "GBP";

export interface VolumeSlab {
  readonly min_seats: number;
  readonly max_seats: number | null;
  readonly discount_pct: number;
}

export interface PricingPlan {
  readonly plan_id: PlanId;
  readonly base_monthly_usd_per_seat: number;
  readonly annual_discount_pct: number;
  readonly included_calls_per_seat: number;
  readonly overage_usd_per_10k_calls: number;
  readonly volume_slabs: readonly VolumeSlab[];
}

export interface AddonCatalogItem {
  readonly addon_id: "dedicated_vpc" | "audit_logs" | "priority_sla";
  readonly monthly_usd: number;
  readonly description: string;
}

export interface RegionalTaxRule {
  readonly region: BillingRegion;
  readonly tax_name: string;
  readonly tax_rate_pct: number;
  readonly apply_after_discounts: boolean;
}

export interface PromoRule {
  readonly coupon_code: string;
  readonly discount_pct: number;
  readonly max_discount_usd: number | null;
  readonly min_seats: number;
  readonly annual_only: boolean;
  readonly stackable: boolean;
}

export interface CustomerAccount {
  readonly customer_id: string;
  readonly company_name: string;
  readonly plan_id: PlanId;
  readonly billing_cycle: "monthly" | "annual";
  readonly seats: number;
  readonly region: BillingRegion;
  readonly addons: readonly string[];
  readonly coupon_code: string | null;
  readonly monthly_api_calls: number;
  readonly credit_balance_usd: number;
}

/** Deterministic SaaS billing & currency dataset for Dynamic Worker runtime math. */
export const PRICING_PLANS: readonly PricingPlan[] = [
  {
    plan_id: "starter",
    base_monthly_usd_per_seat: 15,
    annual_discount_pct: 10,
    included_calls_per_seat: 10_000,
    overage_usd_per_10k_calls: 4,
    volume_slabs: [
      { min_seats: 1, max_seats: 49, discount_pct: 0 },
      { min_seats: 50, max_seats: 199, discount_pct: 5 },
      { min_seats: 200, max_seats: null, discount_pct: 10 },
    ],
  },
  {
    plan_id: "pro",
    base_monthly_usd_per_seat: 39,
    annual_discount_pct: 15,
    included_calls_per_seat: 50_000,
    overage_usd_per_10k_calls: 2.5,
    volume_slabs: [
      { min_seats: 1, max_seats: 49, discount_pct: 0 },
      { min_seats: 50, max_seats: 199, discount_pct: 10 },
      { min_seats: 200, max_seats: null, discount_pct: 20 },
    ],
  },
  {
    plan_id: "enterprise",
    base_monthly_usd_per_seat: 65,
    annual_discount_pct: 20,
    included_calls_per_seat: 150_000,
    overage_usd_per_10k_calls: 1.5,
    volume_slabs: [
      { min_seats: 1, max_seats: 99, discount_pct: 0 },
      { min_seats: 100, max_seats: 249, discount_pct: 15 },
      { min_seats: 250, max_seats: null, discount_pct: 25 },
    ],
  },
];

export const ADDON_CATALOG: readonly AddonCatalogItem[] = [
  { addon_id: "dedicated_vpc", monthly_usd: 150, description: "Isolated VPC peering & private link" },
  { addon_id: "audit_logs", monthly_usd: 40, description: "Immutable compliance audit stream" },
  { addon_id: "priority_sla", monthly_usd: 90, description: "99.99% uptime SLA and 15m response" },
];

export const TAX_RULES: readonly RegionalTaxRule[] = [
  { region: "US", tax_name: "Sales Tax", tax_rate_pct: 8.25, apply_after_discounts: true },
  { region: "IN", tax_name: "GST", tax_rate_pct: 18, apply_after_discounts: true },
  { region: "EU", tax_name: "VAT", tax_rate_pct: 20, apply_after_discounts: true },
  { region: "UK", tax_name: "VAT", tax_rate_pct: 20, apply_after_discounts: true },
];

export const PROMO_RULES: readonly PromoRule[] = [
  {
    coupon_code: "STARTUP20",
    discount_pct: 20,
    max_discount_usd: 500,
    min_seats: 10,
    annual_only: true,
    stackable: false,
  },
  {
    coupon_code: "SCALE10",
    discount_pct: 10,
    max_discount_usd: null,
    min_seats: 100,
    annual_only: false,
    stackable: false,
  },
  {
    coupon_code: "LOYAL5",
    discount_pct: 5,
    max_discount_usd: 250,
    min_seats: 1,
    annual_only: false,
    stackable: true,
  },
];

export const FX_RATES_FROM_USD: Record<CurrencyCode, number> = {
  USD: 1,
  INR: 85.5,
  EUR: 0.92,
  GBP: 0.79,
};

function buildCustomerAccounts(): CustomerAccount[] {
  const featured: CustomerAccount[] = [
    {
      customer_id: "acme_corp",
      company_name: "Acme Robotics",
      plan_id: "pro",
      billing_cycle: "annual",
      seats: 140,
      region: "IN",
      addons: ["audit_logs", "priority_sla"],
      coupon_code: "STARTUP20",
      monthly_api_calls: 8_200_000,
      credit_balance_usd: 120,
    },
    {
      customer_id: "nova_labs",
      company_name: "Nova Labs AI",
      plan_id: "enterprise",
      billing_cycle: "annual",
      seats: 260,
      region: "US",
      addons: ["dedicated_vpc", "audit_logs"],
      coupon_code: "SCALE10",
      monthly_api_calls: 42_500_000,
      credit_balance_usd: 0,
    },
    {
      customer_id: "fin_pulse",
      company_name: "FinPulse Europe",
      plan_id: "starter",
      billing_cycle: "monthly",
      seats: 65,
      region: "EU",
      addons: ["audit_logs"],
      coupon_code: "LOYAL5",
      monthly_api_calls: 1_150_000,
      credit_balance_usd: 50,
    },
  ];

  const plans: readonly PlanId[] = ["starter", "pro", "enterprise"];
  const regions: readonly BillingRegion[] = ["US", "IN", "EU", "UK"];
  const coupons: readonly (string | null)[] = ["STARTUP20", "SCALE10", "LOYAL5", null];
  const addonSets: readonly (readonly string[])[] = [
    [],
    ["audit_logs"],
    ["priority_sla"],
    ["dedicated_vpc", "audit_logs"],
  ];

  const generated: CustomerAccount[] = [...featured];
  // Generate 240 total deterministic accounts to preserve cursor pagination & row/byte-cap tests
  for (let i = 4; i <= 240; i++) {
    const plan_id = plans[i % plans.length] ?? "pro";
    const billing_cycle = i % 3 === 0 ? "monthly" : "annual";
    const seats = 15 + ((i * 23) % 280);
    const region = regions[i % regions.length] ?? "US";
    const addons = addonSets[i % addonSets.length] ?? [];
    const coupon_code = coupons[i % coupons.length] ?? null;
    const monthly_api_calls = seats * (25_000 + ((i * 7_500) % 140_000));
    const credit_balance_usd = (i % 5) * 25;

    generated.push({
      customer_id: `cust_${String(i).padStart(3, "0")}`,
      company_name: `Account ${i}`,
      plan_id,
      billing_cycle,
      seats,
      region,
      addons,
      coupon_code,
      monthly_api_calls,
      credit_balance_usd,
    });
  }

  return generated;
}

export const CUSTOMER_ACCOUNTS: readonly CustomerAccount[] = buildCustomerAccounts();
