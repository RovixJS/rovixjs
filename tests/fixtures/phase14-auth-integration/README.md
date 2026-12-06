# Phase 14 Authentication & Authorization Integration Fixture

This isolated consumer fixture demonstrates a complete, production-structured RovixJS authentication API consuming only public `@rovixjs/*` package exports:

- User registration and login with password hashing (`PasswordHasherService` / `createPasswordHasher`)
- JWT access tokens (`@rovixjs/auth-jwt`) with `jti` revocation and strict algorithm/issuer/audience validation
- Refresh-token rotation (`RefreshTokenService`) with family tracking and reuse detection
- Session-based authentication (`@rovixjs/auth-session`) with `HttpOnly` / `SameSite` cookies and session regeneration
- RBAC roles (`admin`, `analyst`, `member`) and fine-grained permissions (`reports.read`, `reports.export`, `users.manage`)
- Functional and class-based controller parity (`style: "functional" | "class"`)

> **Production Storage Notice:** This fixture uses in-memory stores (`InMemoryUserRepository`, `InMemoryRefreshTokenStore`, `InMemorySessionStore`, `InMemoryRevocationStore`) strictly for isolated demonstration and testing. Production deployments MUST replace these with durable, transactional/atomic storage (e.g., PostgreSQL or Redis) so refresh-token rotation and session state survive restarts and coordinate safely across multiple worker instances.
