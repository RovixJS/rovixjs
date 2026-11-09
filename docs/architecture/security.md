# Security Architecture

Status: Phase 01 proposal  
Related requirements: SEC-001 through SEC-011, SECURITY-001, RATE-001, CORS-001, CSRF-001

## Security model

RovixJS provides secure framework defaults, explicit trust boundaries, safe adapter contracts, and diagnostics. It cannot make insecure application logic safe and cannot stop network-level or volumetric DDoS by itself.

Defense is layered:

1. edge/network: CDN, WAF, load balancer, TLS termination, network ACLs, volumetric filtering;
2. process/protocol: connection/header/time limits, body/upload limits, backpressure, graceful overload;
3. framework: routing normalization, validation, auth boundaries, policy, secure response defaults, safe errors;
4. application/data: business authorization, parameterized data access, output encoding, secrets, audit;
5. supply chain/operations: dependency integrity, least privilege, patching, monitoring, incident response.

## Input and parsing

All network input is untrusted. The framework and adapters must:

- bound URL, header, body, multipart field/file, and decompressed payload sizes;
- reject malformed encodings and ambiguous paths consistently;
- parse content only for allowed content types;
- avoid prototype-bearing maps for attacker-controlled keys where practical;
- guard prototype-pollution keys during object construction/merge;
- expose abort/deadline signals;
- support streaming rather than mandatory buffering;
- distinguish missing, invalid, and unsupported input.

Validation occurs before handlers and policy code consume typed data. Validation does not sanitize for every sink; SQL, shell, HTML, header, log, and path contexts require their own safe APIs/encoding.

## Injection prevention

Database adapters and generated examples use parameterized ORM/query APIs. RovixJS should never encourage string concatenation of queries or shell commands. Header values, redirects, filenames, templates, and log fields receive context-specific validation.

The framework cannot guarantee injection prevention inside arbitrary user code. Documentation must state the boundary clearly.

## Authentication

Authentication adapters turn credentials into a framework-neutral principal and authentication metadata. They own provider/JWT/session verification details and must define:

- issuer/audience/algorithm and key rules where applicable;
- clock tolerance and expiry policy;
- credential extraction precedence;
- revocation/session behavior;
- failure versus anonymous semantics;
- safe logging/redaction;
- cache and key-rotation behavior.

No generic package should accept any JWT algorithm or issuer by default.

## Authorization

Authorization is separate and evaluated after authentication. Routes declare required policies/scopes/roles through extensible metadata. Policies receive a principal and explicit resource/context; policy errors deny rather than accidentally permit.

Business object ownership remains application logic. Framework role checks are convenience, not a replacement for resource authorization.

## Browser-facing controls

### CORS

Default cross-origin behavior is deny unless configured. Credentialed requests cannot use a wildcard origin. Origin reflection requires an allowlist predicate. Preflight caching and allowed headers/methods are explicit.

### CSRF

CSRF protection applies when browsers automatically attach credentials, particularly cookies/sessions. Token/origin strategies integrate with session/cookie packages. Pure bearer-token APIs not using ambient credentials may not need CSRF tokens, but still require CORS and XSS-aware design.

### Cookies and sessions

Secure, HttpOnly, appropriate SameSite, scoped path/domain, bounded lifetime, rotation, signing/encryption policy, and fixation prevention are defaults. Production startup warns/rejects secure cookies over an obviously insecure public configuration unless trusted proxy/TLS metadata is configured correctly.

### Headers

Safe presets include content type sniffing protection and conservative framing/referrer/resource policies. Content Security Policy is application-specific and cannot be a one-size-fits-all string. HSTS is enabled only when deployment TLS ownership is understood.

## Rate limiting and abuse controls

Rate limit identity, key trust, window/algorithm, distributed consistency, failure mode, response headers, exemptions, and store behavior must be explicit. Process-local storage is for development/single-process use only.

Other application-layer DoS controls include:

- maximum body/header/parameter/multipart sizes;
- request and handler deadlines where cancellation is possible;
- bounded queue/concurrency for expensive operations;
- streaming backpressure;
- pagination and query-complexity limits;
- upload cleanup;
- connection and dependency pool budgets;
- worker task size/time limits;
- circuit breaking/retry budgets in adapters where appropriate.

Retries must use backoff/jitter and must not amplify an outage.

## Proxy and client identity

Forwarded headers are trusted only from configured proxy hops/networks. Client IP, scheme, and host derivation cannot trust arbitrary inbound forwarding headers. Host validation and absolute URL generation need explicit allowed-host/proxy configuration.

## Error and diagnostic safety

Production client errors include a stable public code/status and correlation ID, not stack traces, filesystem paths, query details, provider internals, secrets, or raw invalid credentials. Full private logs are still redacted.

Development detail is enabled by environment mode, never by an attacker-controlled request flag.

## Secrets and configuration

Secrets enter through supported secret/environment sources, are validated for presence, marked secret in schemas, and redacted recursively. Generated environment files contain names and safe placeholders, not working credentials.

Secret rotation may require restart unless an adapter explicitly supports atomic reload. Health endpoints report capability/status, not secret values or sensitive topology.

## File uploads and paths

Uploads stream to controlled storage, use generated internal names, enforce count/size/type policy, and clean partial files on abort. Client filenames are metadata, not filesystem paths. Archive extraction and content scanning are separate explicit services.

Static/file response APIs resolve against declared roots, prevent traversal/symlink escapes according to policy, and use safe content disposition.

## Dependency and release security

Use lockfile integrity, dependency review, supported peer ranges, SBOMs, vulnerability triage, provenance/trusted publication, least-privilege release credentials, protected environments, and a documented disclosure/patch process. Package tarballs are inspected before release.

An official adapter's security support cannot exceed the upstream versions it tests and supports.

## Logging, audit, and privacy

Structured logs use allowlisted serializers and redact authorization, cookie, token, password, secret, connection-string, and configured custom paths. Request/response bodies are not logged by default.

Security audit events are distinct from debug/request logs and include actor, action, resource, outcome, correlation, and trusted time without sensitive payloads. Retention and privacy are deployment policy.

## Security testing

Required suites include:

- malformed URL/header/body and parser fuzz tests;
- route normalization/traversal/prototype pollution;
- auth algorithm/issuer/audience/expiry negative cases;
- authorization default-deny and policy failures;
- CORS/CSRF/cookie/proxy configuration matrices;
- rate-limit bypass/store failure behavior;
- upload abort/limit/cleanup;
- error/log secret leakage;
- dependency/package provenance and tarball content.

Independent review should precede a stable public release of core request parsing, router, auth, sessions, uploads, and proxy handling.

## Infrastructure boundary

RovixJS mitigates application-layer exhaustion and helps applications behave safely under load. A WAF/CDN/load balancer/provider is still required for volumetric attacks, TLS/network policy, bot filtering, global rate enforcement, and origin shielding. Documentation and marketing must never imply otherwise.
