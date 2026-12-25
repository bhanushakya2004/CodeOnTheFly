import { z } from "zod";
import {
  CalcCustomerAccountsInputSchema,
  CalcFxRatesInputSchema,
  CalcPricingPlansInputSchema,
  CalcTaxAndPromosInputSchema,
} from "./sample-tools.js";

export interface GatewayToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema);
}

export const GATEWAY_TOOL_CATALOG: readonly GatewayToolDefinition[] = [
  {
    name: "calc_pricing_plans",
    title: "Read SaaS Pricing Plans & Add-ons",
    description:
      "Return base monthly seat pricing, annual billing discounts, tiered volume slabs, included API call quotas, overage rates, and optional add-ons.",
    inputSchema: toJsonSchema(CalcPricingPlansInputSchema),
  },
  {
    name: "calc_tax_and_promos",
    title: "Read Regional Tax & Promo Coupon Rules",
    description:
      "Return GST/VAT/Sales Tax percentages by region (US, IN, EU, UK) and coupon code eligibility, caps, and stackability rules.",
    inputSchema: toJsonSchema(CalcTaxAndPromosInputSchema),
  },
  {
    name: "calc_fx_rates",
    title: "Read Currency Exchange Rates",
    description:
      "Return deterministic FX rates relative to USD for converting computed quotes into USD, INR, EUR, or GBP.",
    inputSchema: toJsonSchema(CalcFxRatesInputSchema),
  },
  {
    name: "calc_customer_accounts",
    title: "Query Customer Usage & Subscription Accounts",
    description:
      "Fetch customer account billing profiles (plan, seats, billing cycle, region, add-ons, coupon, monthly API calls, credit balance) with cursor pagination.",
    inputSchema: toJsonSchema(CalcCustomerAccountsInputSchema),
  },
];
