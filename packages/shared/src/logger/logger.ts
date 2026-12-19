import type { LogLevel } from "../config/env.js";
import { redactObject } from "./redact.js";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LogContext {
  readonly trace_id?: string;
  readonly span_id?: string;
  readonly conversation_id?: string;
  readonly run_id?: string;
  readonly step?: number;
}

export interface LogRecord {
  readonly ts: string;
  readonly level: LogLevel;
  readonly event: string;
  readonly service: string;
  readonly env: string;
  readonly trace_id?: string;
  readonly span_id?: string;
  readonly conversation_id?: string;
  readonly run_id?: string;
  readonly step?: number;
  readonly attrs: Record<string, unknown>;
}

export type LogSink = (line: string) => void;

/**
 * Structured JSON-lines logger enforcing an explicit field allow-list and secret redaction.
 * Writes to stderr by default so stdout stays clean for CLI answers and stdio protocols.
 */
export class StructuredLogger {
  private readonly service: string;
  private readonly env: string;
  private readonly minLevel: number;
  private readonly sink: LogSink;
  private readonly baseContext: LogContext;

  constructor(options: {
    service: string;
    env: string;
    level?: LogLevel;
    sink?: LogSink;
    context?: LogContext;
  }) {
    this.service = options.service;
    this.env = options.env;
    this.minLevel = LEVEL_WEIGHT[options.level ?? "info"];
    this.sink = options.sink ?? ((line) => process.stderr.write(`${line}\n`));
    this.baseContext = options.context ?? {};
  }

  child(context: LogContext): StructuredLogger {
    return new StructuredLogger({
      service: this.service,
      env: this.env,
      level: this.levelFromWeight(this.minLevel),
      sink: this.sink,
      context: { ...this.baseContext, ...context },
    });
  }

  debug(event: string, attrs: Record<string, unknown> = {}, ctx: LogContext = {}): void {
    this.emit("debug", event, attrs, ctx);
  }

  info(event: string, attrs: Record<string, unknown> = {}, ctx: LogContext = {}): void {
    this.emit("info", event, attrs, ctx);
  }

  warn(event: string, attrs: Record<string, unknown> = {}, ctx: LogContext = {}): void {
    this.emit("warn", event, attrs, ctx);
  }

  error(event: string, attrs: Record<string, unknown> = {}, ctx: LogContext = {}): void {
    this.emit("error", event, attrs, ctx);
  }

  private emit(
    level: LogLevel,
    event: string,
    attrs: Record<string, unknown>,
    ctx: LogContext,
  ): void {
    if (LEVEL_WEIGHT[level] < this.minLevel) {
      return;
    }

    const merged: LogContext = { ...this.baseContext, ...ctx };
    const safeAttrs = redactObject(attrs) as Record<string, unknown>;

    const record: LogRecord = {
      ts: new Date().toISOString(),
      level,
      event,
      service: this.service,
      env: this.env,
      ...(merged.trace_id !== undefined ? { trace_id: merged.trace_id } : {}),
      ...(merged.span_id !== undefined ? { span_id: merged.span_id } : {}),
      ...(merged.conversation_id !== undefined
        ? { conversation_id: merged.conversation_id }
        : {}),
      ...(merged.run_id !== undefined ? { run_id: merged.run_id } : {}),
      ...(merged.step !== undefined ? { step: merged.step } : {}),
      attrs: safeAttrs,
    };

    this.sink(JSON.stringify(record));
  }

  private levelFromWeight(weight: number): LogLevel {
    if (weight <= 10) return "debug";
    if (weight <= 20) return "info";
    if (weight <= 30) return "warn";
    return "error";
  }
}
