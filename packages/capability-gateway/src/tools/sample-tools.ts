import { z } from "zod";
import {
  ADDON_CATALOG,
  CUSTOMER_ACCOUNTS,
  FX_RATES_FROM_USD,
  PRICING_PLANS,
  PROMO_RULES,
  TAX_RULES,
} from "../data/sample-dataset.js";
import { buildErrorEnvelope, buildSuccessEnvelope } from "../policy/envelope.js";
import type { AuthenticatedCaller } from "../policy/guards.js";

export const CalcPricingPlansInputSchema = z.object({
  plan_id: z.enum(["starter", "pro", "enterprise"]).optional(),
});

export const CalcTaxAndPromosInputSchema = z.object({
  region: z.enum(["US", "IN", "EU", "UK"]).optional(),
  coupon_code: z.string().min(1).optional(),
});

export const CalcFxRatesInputSchema = z.object({
  base: z.enum(["USD"]).default("USD"),
  target: z.enum(["USD", "INR", "EUR", "GBP"]).optional(),
});

export const CalcCustomerAccountsInputSchema = z.object({
  customer_id: z.string().min(1).optional(),
  region: z.enum(["US", "IN", "EU", "UK"]).optional(),
  plan_id: z.enum(["starter", "pro", "enterprise"]).optional(),
  limit: z.number().int().min(1).max(5000).default(100),
  cursor: z.string().optional(),
});

export interface ToolExecutionResult {
  readonly envelope: ReturnType<typeof buildSuccessEnvelope>["envelope"];
  readonly mcpResult: ReturnType<typeof buildSuccessEnvelope>["mcpResult"];
}

/**
 * Executes an allow-listed Capability Gateway billing rule or customer lookup,
 * enforcing Zod validation and caller row/byte caps.
 */
export function executeGatewayTool(
  toolName: string,
  rawArgs: unknown,
  caller: AuthenticatedCaller,
): ToolExecutionResult {
  const started = performance.now();

  if (toolName === "calc_pricing_plans") {
    const parsed = CalcPricingPlansInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const plans = parsed.data.plan_id
      ? PRICING_PLANS.filter((p) => p.plan_id === parsed.data.plan_id)
      : [...PRICING_PLANS];

    return buildSuccessEnvelope({
      data: {
        plans,
        addons: ADDON_CATALOG,
      },
      rowCount: plans.length,
      durationMs: Math.round(performance.now() - started),
    });
  }

  if (toolName === "calc_tax_and_promos") {
    const parsed = CalcTaxAndPromosInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const taxRules = parsed.data.region
      ? TAX_RULES.filter((t) => t.region === parsed.data.region)
      : [...TAX_RULES];
    const promoRules = parsed.data.coupon_code
      ? PROMO_RULES.filter(
          (p) => p.coupon_code.toUpperCase() === parsed.data.coupon_code!.toUpperCase(),
        )
      : [...PROMO_RULES];

    return buildSuccessEnvelope({
      data: {
        tax_rules: taxRules,
        promo_rules: promoRules,
      },
      rowCount: taxRules.length + promoRules.length,
      durationMs: Math.round(performance.now() - started),
    });
  }

  if (toolName === "calc_fx_rates") {
    const parsed = CalcFxRatesInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const rates = parsed.data.target
      ? { [parsed.data.target]: FX_RATES_FROM_USD[parsed.data.target] }
      : FX_RATES_FROM_USD;

    return buildSuccessEnvelope({
      data: {
        base: parsed.data.base,
        rates,
      },
      rowCount: Object.keys(rates).length,
      durationMs: Math.round(performance.now() - started),
    });
  }

  if (toolName === "calc_customer_accounts") {
    const parsed = CalcCustomerAccountsInputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return buildErrorEnvelope({
        errorClass: "model_malformed",
        message: parsed.error.message,
      });
    }

    const matched = CUSTOMER_ACCOUNTS.filter((acc) => {
      if (parsed.data.customer_id && acc.customer_id !== parsed.data.customer_id) {
        return false;
      }
      if (parsed.data.region && acc.region !== parsed.data.region) {
        return false;
      }
      if (parsed.data.plan_id && acc.plan_id !== parsed.data.plan_id) {
        return false;
      }
      return true;
    });

    const offset = parsed.data.cursor
      ? Math.max(0, Number.parseInt(parsed.data.cursor, 10) || 0)
      : 0;
    const effectiveLimit = Math.min(parsed.data.limit, caller.maxRows);
    const candidateSlice = matched.slice(offset, offset + effectiveLimit);

    const byteBudget = Math.max(2048, caller.maxBytes - 1024);
    const fitted: typeof candidateSlice = [];
    let approxBytes = 2;
    let byteCapped = false;
    for (const row of candidateSlice) {
      const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8") + 1;
      if (fitted.length > 0 && approxBytes + rowBytes > byteBudget) {
        byteCapped = true;
        break;
      }
      fitted.push(row);
      approxBytes += rowBytes;
    }

    const hasMore = offset + fitted.length < matched.length;
    const rowCapped = parsed.data.limit > caller.maxRows && hasMore;
    const truncated = byteCapped || rowCapped;

    return buildSuccessEnvelope({
      data: fitted,
      rowCount: fitted.length,
      truncated,
      ...(truncated
        ? { truncationReason: byteCapped ? ("byte_cap" as const) : ("row_cap" as const) }
        : {}),
      nextCursor: hasMore ? String(offset + fitted.length) : null,
      durationMs: Math.round(performance.now() - started),
    });
  }

  return buildErrorEnvelope({
    errorClass: "connector_denied",
    message: `Unsupported tool: ${toolName}`,
  });
}
