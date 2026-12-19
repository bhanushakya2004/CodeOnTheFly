# Security Policy

## Security Architecture Overview

**CodeOnTheFly** treats both LLM-generated code and retrieved data as untrusted:

- **Sandboxing & Capability Scoping:** Untrusted code runs inside isolated V8 sandboxes with no ambient network egress or credentials, mediating data access strictly through policy-checked capability boundaries.
- **Credential Hygiene:** AWS credentials, bearer tokens, and connector secrets are never persisted to SQLite, telemetry spans, or structured logs.
- **Tamper-Evident Audit Trail:** Security- and governance-relevant actions (such as model selection warnings, policy denials, and run outcomes) are recorded in an append-only SHA-256 hash-chained `audit_events` log.
- **Fail-Closed Defaults:** Configuration validation and access checks reject invalid or incomplete inputs before execution.

## Reporting a Vulnerability

If you discover a security vulnerability in **CodeOnTheFly**:

1. **Do not** open a public GitHub issue with exploit details.
2. Report the issue privately via GitHub Security Advisories (**Security -> Advisories -> Report a vulnerability**) on this repository.
3. Include reproduction steps, affected package/component, and potential impact.

Maintainers will acknowledge receipt promptly and coordinate remediation and disclosure once a fix is verified.
