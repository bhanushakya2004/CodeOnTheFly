/**
 * Deterministic in-sandbox calculation toolkit exposed under `calc.*` inside
 * Cloudflare Dynamic Worker V8 isolates (no RPC overhead, no network, zero dependencies).
 */

export const CALC_TYPES_DECLARATION = `declare const calc: {
  /** Exact BigInt factorial as a decimal string (supports 0 <= n <= 20000, e.g. calc.factorial(1332)). */
  factorial(n: number | string | bigint): string;
  /** Exact BigInt addition returning a decimal integer string. */
  bigAdd(a: number | string | bigint, b: number | string | bigint): string;
  /** Exact BigInt subtraction returning a decimal integer string. */
  bigSub(a: number | string | bigint, b: number | string | bigint): string;
  /** Exact BigInt multiplication returning a decimal integer string. */
  bigMul(a: number | string | bigint, b: number | string | bigint): string;
  /**
   * Exact arbitrary-precision division for huge integers (e.g. (1332! + 92) / 99).
   * Returns exact quotient, remainder, fixed-precision decimal string, and scientific notation.
   */
  bigDivDecimal(
    numerator: number | string | bigint,
    denominator: number | string | bigint,
    precision?: number,
  ): {
    quotient: string;
    remainder: string;
    decimal: string;
    scientific: string;
    numeratorDigits: number;
    denominatorDigits: number;
  };
  /** Decimal-safe half-away-from-zero rounding (e.g. calc.round(1.005, 2) === 1.01). */
  round(value: number, decimals?: number): number;
  /** Kahan compensated sum to minimize floating-point drift across arrays. */
  sum(values: number[]): number;
  /** Percentage helper: calc.pct(2000, 18) === 360. */
  pct(value: number, percent: number): number;
  /** Compound interest summary: finalAmount, interestEarned, effectiveAnnualRatePct. */
  compound(
    principal: number,
    annualRatePct: number,
    periodsPerYear?: number,
    years?: number,
  ): { finalAmount: number; interestEarned: number; effectiveAnnualRatePct: number };
  /** Reducing-balance loan EMI calculator: monthlyEmi, rawMonthlyEmi, totalPayment, totalInterest. */
  emi(
    principal: number,
    annualRatePct: number,
    months: number,
  ): { monthlyEmi: number; rawMonthlyEmi: number; totalPayment: number; totalInterest: number };
  /** Net Present Value using decimal discount rate (e.g. 0.10 for 10%) with cashflows[0] at t=0. */
  npv(rateDecimal: number, cashflows: number[]): number;
  /** Internal Rate of Return as a decimal rate (e.g. 0.1487 for 14.87%), or null if no real root. */
  irr(cashflows: number[], guess?: number): number | null;
  /** Compound Annual Growth Rate as a decimal rate (e.g. 0.12 for 12%). */
  cagr(startValue: number, endValue: number, years: number): number;
  /** Converts between common distance, volume, mass, time, speed, and temperature units. */
  convertUnits(value: number, from: string, to: string): number;
};`;

/**
 * Pure JavaScript prelude evaluated inside the Dynamic Worker isolate alongside `calc` Proxy.
 * Own properties assigned onto `calc` take precedence over the RPC Proxy trap.
 */
export const CALC_PRELUDE = String.raw`
(() => {
  const MAX_FACTORIAL_N = 20000;
  const MAX_DIV_PRECISION = 200;

  function toBig(val, label) {
    if (typeof val === "bigint") return val;
    if (typeof val === "number") {
      if (!Number.isFinite(val) || !Number.isInteger(val)) {
        throw new Error(label + " must be a finite integer");
      }
      return BigInt(val);
    }
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (!/^[+-]?\d+$/.test(trimmed)) {
        throw new Error(label + " must be a valid integer string");
      }
      return BigInt(trimmed);
    }
    throw new Error(label + " must be a number, bigint, or integer string");
  }

  function factorial(n) {
    const bigN = toBig(n, "n");
    if (bigN < 0n) throw new Error("factorial input must be >= 0");
    if (bigN > BigInt(MAX_FACTORIAL_N)) {
      throw new Error("factorial input exceeds sandbox limit of " + MAX_FACTORIAL_N);
    }
    let acc = 1n;
    for (let i = 2n; i <= bigN; i++) {
      acc *= i;
    }
    return acc.toString();
  }

  function bigAdd(a, b) {
    return (toBig(a, "a") + toBig(b, "b")).toString();
  }

  function bigSub(a, b) {
    return (toBig(a, "a") - toBig(b, "b")).toString();
  }

  function bigMul(a, b) {
    return (toBig(a, "a") * toBig(b, "b")).toString();
  }

  function formatScientific(intStr, fracStr, negative) {
    const sign = negative ? "-" : "";
    const firstNonZero = intStr.search(/[1-9]/);
    if (firstNonZero !== -1) {
      const significant = intStr.slice(firstNonZero) + fracStr;
      const exp = intStr.length - firstNonZero - 1;
      const lead = significant[0];
      const rest = significant.slice(1, 16).replace(/0+$/, "");
      return sign + lead + (rest ? "." + rest : "") + "e+" + exp;
    }
    const fracNonZero = fracStr.search(/[1-9]/);
    if (fracNonZero === -1) return "0";
    const significant = fracStr.slice(fracNonZero);
    const exp = -(fracNonZero + 1);
    const lead = significant[0];
    const rest = significant.slice(1, 16).replace(/0+$/, "");
    return sign + lead + (rest ? "." + rest : "") + "e" + exp;
  }

  function bigDivDecimal(numerator, denominator, precision = 16) {
    const num = toBig(numerator, "numerator");
    const den = toBig(denominator, "denominator");
    if (den === 0n) throw new Error("Division by zero");
    const prec = Math.max(0, Math.min(MAX_DIV_PRECISION, Math.trunc(Number(precision))));

    const negative = (num < 0n) !== (den < 0n);
    const absNum = num < 0n ? -num : num;
    const absDen = den < 0n ? -den : den;

    const absQuotient = absNum / absDen;
    const absRem = absNum % absDen;

    const quotientStr = (negative && absQuotient > 0n ? "-" : "") + absQuotient.toString();
    const signedRem = (num < 0n && absRem > 0n ? "-" : "") + absRem.toString();

    let fracStr = "";
    if (prec > 0) {
      const scaled = (absRem * (10n ** BigInt(prec))) / absDen;
      fracStr = scaled.toString().padStart(prec, "0");
    }

    const intStr = absQuotient.toString();
    const signPrefix = negative && (absQuotient > 0n || absRem > 0n) ? "-" : "";
    const decimal = prec > 0 ? signPrefix + intStr + "." + fracStr : signPrefix + intStr;
    const scientific = formatScientific(intStr, fracStr, negative && (absQuotient > 0n || absRem > 0n));

    return {
      quotient: quotientStr,
      remainder: signedRem,
      decimal,
      scientific,
      numeratorDigits: absNum.toString().length,
      denominatorDigits: absDen.toString().length,
    };
  }

  function round(value, decimals = 2) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error("round value must be a finite number");
    }
    const d = Math.max(0, Math.min(12, Math.trunc(Number(decimals))));
    if (Object.is(value, -0)) return 0;
    const sign = value < 0 ? -1 : 1;
    const abs = Math.abs(value);
    const absStr = String(abs);
    if (!absStr.includes("e") && !absStr.includes("E")) {
      const shifted = Number(absStr + "e" + d);
      if (Number.isFinite(shifted)) {
        const mr = Math.round(shifted);
        const mrStr = String(mr);
        if (!mrStr.includes("e") && !mrStr.includes("E")) {
          const unshifted = Number(mrStr + "e-" + d);
          if (Number.isFinite(unshifted)) {
            const res = sign * unshifted;
            return Object.is(res, -0) ? 0 : res;
          }
        }
      }
    }
    const factor = Math.pow(10, d);
    const res = sign * (Math.round((abs + Number.EPSILON) * factor) / factor);
    return Object.is(res, -0) ? 0 : res;
  }

  function sum(values) {
    if (!Array.isArray(values)) throw new Error("sum expects an array of numbers");
    let total = 0;
    let c = 0;
    for (let i = 0; i < values.length; i++) {
      const v = Number(values[i]);
      if (!Number.isFinite(v)) throw new Error("sum encountered non-finite value at index " + i);
      const y = v - c;
      const t = total + y;
      c = (t - total) - y;
      total = t;
    }
    return total;
  }

  function pct(value, percent) {
    return round((Number(value) * Number(percent)) / 100, 6);
  }

  function compound(principal, annualRatePct, periodsPerYear = 12, years = 1) {
    const p = Number(principal);
    const r = Number(annualRatePct) / 100;
    const n = Number(periodsPerYear);
    const t = Number(years);
    if (!Number.isFinite(p) || !Number.isFinite(r) || n <= 0 || t < 0) {
      throw new Error("Invalid compound interest parameters");
    }
    const rawAmount = p * Math.pow(1 + r / n, n * t);
    const finalAmount = round(rawAmount, 2);
    const interestEarned = round(rawAmount - p, 2);
    const effectiveAnnualRatePct = round((Math.pow(1 + r / n, n) - 1) * 100, 4);
    return { finalAmount, interestEarned, effectiveAnnualRatePct };
  }

  function emi(principal, annualRatePct, months) {
    const p = Number(principal);
    const n = Math.trunc(Number(months));
    const annual = Number(annualRatePct);
    if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(n) || n <= 0 || !Number.isFinite(annual) || annual < 0) {
      throw new Error("Invalid EMI parameters");
    }
    let rawMonthlyEmi;
    if (annual === 0) {
      rawMonthlyEmi = p / n;
    } else {
      const r = annual / 100 / 12;
      const factor = Math.pow(1 + r, n);
      rawMonthlyEmi = (p * r * factor) / (factor - 1);
    }
    const monthlyEmi = round(rawMonthlyEmi, 2);
    const totalPayment = round(rawMonthlyEmi * n, 2);
    const totalInterest = round(totalPayment - p, 2);
    return { monthlyEmi, rawMonthlyEmi, totalPayment, totalInterest };
  }

  function npv(rateDecimal, cashflows) {
    const r = Number(rateDecimal);
    if (!Number.isFinite(r) || r <= -1) throw new Error("Discount rate must be > -1");
    if (!Array.isArray(cashflows) || cashflows.length === 0) {
      throw new Error("cashflows must be a non-empty array");
    }
    const terms = [];
    for (let t = 0; t < cashflows.length; t++) {
      terms.push(Number(cashflows[t]) / Math.pow(1 + r, t));
    }
    return round(sum(terms), 6);
  }

  function irr(cashflows, guess = 0.1) {
    if (!Array.isArray(cashflows) || cashflows.length < 2) {
      throw new Error("irr requires at least 2 cashflows");
    }
    const hasPos = cashflows.some((c) => Number(c) > 0);
    const hasNeg = cashflows.some((c) => Number(c) < 0);
    if (!hasPos || !hasNeg) return null;

    function evalNpv(rate) {
      let acc = 0;
      for (let t = 0; t < cashflows.length; t++) {
        acc += Number(cashflows[t]) / Math.pow(1 + rate, t);
      }
      return acc;
    }

    function evalDeriv(rate) {
      let acc = 0;
      for (let t = 1; t < cashflows.length; t++) {
        acc -= (t * Number(cashflows[t])) / Math.pow(1 + rate, t + 1);
      }
      return acc;
    }

    let rate = Number.isFinite(guess) && guess > -0.99 ? guess : 0.1;
    for (let iter = 0; iter < 100; iter++) {
      const f = evalNpv(rate);
      if (Math.abs(f) < 1e-9) return round(rate, 8);
      const df = evalDeriv(rate);
      if (Math.abs(df) < 1e-12) break;
      const next = rate - f / df;
      if (!Number.isFinite(next) || next <= -0.999 || next > 100) break;
      if (Math.abs(next - rate) < 1e-9) return round(next, 8);
      rate = next;
    }

    // Bisection fallback across [-0.99, 10]
    let lo = -0.99;
    let hi = 10;
    let fLo = evalNpv(lo);
    const fHi = evalNpv(hi);
    if (fLo * fHi > 0) return null;
    for (let i = 0; i < 120; i++) {
      const mid = (lo + hi) / 2;
      const fMid = evalNpv(mid);
      if (Math.abs(fMid) < 1e-9 || Math.abs(hi - lo) < 1e-10) return round(mid, 8);
      if (fLo * fMid <= 0) {
        hi = mid;
      } else {
        lo = mid;
        fLo = fMid;
      }
    }
    return round((lo + hi) / 2, 8);
  }

  function cagr(startValue, endValue, years) {
    const start = Number(startValue);
    const end = Number(endValue);
    const y = Number(years);
    if (start <= 0 || end < 0 || y <= 0) {
      throw new Error("cagr requires startValue > 0, endValue >= 0, years > 0");
    }
    return round(Math.pow(end / start, 1 / y) - 1, 8);
  }

  const UNIT_TABLE = {
    // Distance (base: m)
    m: ["distance", 1], meter: ["distance", 1], meters: ["distance", 1], metre: ["distance", 1], metres: ["distance", 1],
    km: ["distance", 1000], kilometer: ["distance", 1000], kilometers: ["distance", 1000], kilometre: ["distance", 1000], kilometres: ["distance", 1000],
    cm: ["distance", 0.01], mm: ["distance", 0.001],
    mi: ["distance", 1609.344], mile: ["distance", 1609.344], miles: ["distance", 1609.344],
    yd: ["distance", 0.9144], ft: ["distance", 0.3048], in: ["distance", 0.0254],
    // Volume (base: l)
    l: ["volume", 1], liter: ["volume", 1], liters: ["volume", 1], litre: ["volume", 1], litres: ["volume", 1],
    ml: ["volume", 0.001],
    gal: ["volume", 3.785411784], gallon: ["volume", 3.785411784], gallons: ["volume", 3.785411784],
    // Mass (base: kg)
    kg: ["mass", 1], kilogram: ["mass", 1], kilograms: ["mass", 1],
    g: ["mass", 0.001], gram: ["mass", 0.001], grams: ["mass", 0.001],
    mg: ["mass", 0.000001],
    lb: ["mass", 0.45359237], lbs: ["mass", 0.45359237],
    oz: ["mass", 0.028349523125],
    ton: ["mass", 907.18474], tonne: ["mass", 1000], tonnes: ["mass", 1000],
    // Time (base: s)
    ms: ["time", 0.001],
    s: ["time", 1], sec: ["time", 1], second: ["time", 1], seconds: ["time", 1],
    min: ["time", 60], mins: ["time", 60], minute: ["time", 60], minutes: ["time", 60],
    h: ["time", 3600], hr: ["time", 3600], hrs: ["time", 3600], hour: ["time", 3600], hours: ["time", 3600],
    day: ["time", 86400], days: ["time", 86400],
    week: ["time", 604800], weeks: ["time", 604800],
    // Speed (base: m/s)
    "m/s": ["speed", 1], mps: ["speed", 1],
    "km/h": ["speed", 1 / 3.6], kmh: ["speed", 1 / 3.6], kph: ["speed", 1 / 3.6],
    mph: ["speed", 0.44704],
  };

  function normTempUnit(u) {
    const k = String(u).trim().toLowerCase();
    if (k === "c" || k === "celsius" || k === "°c") return "c";
    if (k === "f" || k === "fahrenheit" || k === "°f") return "f";
    if (k === "k" || k === "kelvin") return "k";
    return null;
  }

  function convertUnits(value, from, to) {
    const v = Number(value);
    if (!Number.isFinite(v)) throw new Error("convertUnits value must be finite");
    const tFrom = normTempUnit(from);
    const tTo = normTempUnit(to);
    if (tFrom && tTo) {
      const c = tFrom === "c" ? v : tFrom === "f" ? (v - 32) * (5 / 9) : v - 273.15;
      const out = tTo === "c" ? c : tTo === "f" ? c * (9 / 5) + 32 : c + 273.15;
      return round(out, 6);
    }
    const uFrom = UNIT_TABLE[String(from).trim().toLowerCase()];
    const uTo = UNIT_TABLE[String(to).trim().toLowerCase()];
    if (!uFrom || !uTo) {
      throw new Error("Unsupported unit conversion: " + from + " -> " + to);
    }
    if (uFrom[0] !== uTo[0]) {
      throw new Error("Incompatible unit categories: " + uFrom[0] + " vs " + uTo[0]);
    }
    return round((v * uFrom[1]) / uTo[1], 8);
  }

  Object.assign(calc, {
    factorial,
    bigAdd,
    bigSub,
    bigMul,
    bigDivDecimal,
    round,
    sum,
    pct,
    compound,
    emi,
    npv,
    irr,
    cagr,
    convertUnits,
  });
})();
`;
