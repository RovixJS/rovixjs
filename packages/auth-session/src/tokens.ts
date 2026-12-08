import { createToken } from "@rovixjs/core";

import type { SessionService } from "./session.js";
import type { SessionStore } from "./store.js";

export const SESSION_SERVICE_TOKEN = createToken<SessionService>("SessionService");
export const SESSION_STORE_TOKEN = createToken<SessionStore>("SessionStore");
