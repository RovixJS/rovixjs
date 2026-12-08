import type { HttpResponseHeaderValue } from "@rovixjs/http";

export type AuthClaims = Readonly<Record<string, unknown>>;

export interface AuthPrincipal<TClaims extends AuthClaims = AuthClaims> {
  readonly authMethod: string;
  readonly claims?: TClaims | undefined;
  readonly expiresAt?: number | undefined;
  readonly issuedAt?: number | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
  readonly sessionId?: string | undefined;
  readonly subject: string;
  readonly tenantId?: string | undefined;
  readonly tokenId?: string | undefined;
}

export type AuthenticationResult<TPrincipal extends AuthPrincipal = AuthPrincipal> =
  | {
      readonly authenticated: true;
      readonly headers?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
      readonly principal: TPrincipal;
    }
  | {
      readonly authenticated: false;
      readonly code?: string | undefined;
      readonly headers?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
      readonly missing?: boolean | undefined;
      readonly reason?: string | undefined;
    };

export type CredentialExtractor = (
  target: unknown,
) => string | undefined | Promise<string | undefined>;

export interface AuthStrategy<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  readonly name: string;
  authenticate(
    target: unknown,
  ): Promise<AuthenticationResult<TPrincipal>> | AuthenticationResult<TPrincipal>;
}

export interface MutableAuthContext<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  principal: TPrincipal | undefined;
  strategyName?: string | undefined;
  readonly authenticated: boolean;
}

export interface SubjectAccess {
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
}

export type SubjectAccessResolver<TPrincipal extends AuthPrincipal = AuthPrincipal> = (
  principal: TPrincipal,
  target: unknown,
) => Promise<SubjectAccess> | SubjectAccess;

export interface RevocationStore {
  dispose?(): Promise<void> | void;
  getUserRevokedBefore(userId: string): Promise<number | undefined> | number | undefined;
  isTokenRevoked(tokenId: string): Promise<boolean> | boolean;
  isUserRevoked(userId: string, issuedAtMs?: number): Promise<boolean> | boolean;
  revokeToken(tokenId: string, expiresAtMs?: number, reason?: string): Promise<void> | void;
  revokeUser(userId: string, revokedBeforeMs?: number, reason?: string): Promise<void> | void;
}
