import { createToken } from "@rovixjs/core";

import type { JwtAuthService } from "./jwt.js";
import type { RefreshTokenService, RefreshTokenStore } from "./refresh.js";

export const JWT_AUTH_TOKEN = createToken<JwtAuthService>("JwtAuthService");
export const REFRESH_TOKEN_SERVICE_TOKEN = createToken<RefreshTokenService>("RefreshTokenService");
export const REFRESH_TOKEN_STORE_TOKEN = createToken<RefreshTokenStore>("RefreshTokenStore");
