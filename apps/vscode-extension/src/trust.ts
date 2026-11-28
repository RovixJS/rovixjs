export interface WorkspaceTrustEvaluation {
  readonly allowed: boolean;
  readonly reason?: string | undefined;
}

export const UNTRUSTED_WORKSPACE_MESSAGE =
  "RovixJS CLI execution is disabled in Restricted Mode (untrusted workspace). Trust this workspace to run rovix inspect, doctor, and generate commands.";

/**
 * Evaluates whether the extension is permitted to invoke the local CLI binary.
 * Never executes project application code regardless of trust; even CLI invocation
 * requires an explicitly trusted workspace so workspace-local binaries cannot run unprompted.
 */
export function evaluateWorkspaceTrust(isTrusted: boolean): WorkspaceTrustEvaluation {
  if (!isTrusted) {
    return {
      allowed: false,
      reason: UNTRUSTED_WORKSPACE_MESSAGE,
    };
  }
  return { allowed: true };
}

export function assertTrustedWorkspace(isTrusted: boolean): void {
  const result = evaluateWorkspaceTrust(isTrusted);
  if (!result.allowed) {
    throw new Error(result.reason ?? UNTRUSTED_WORKSPACE_MESSAGE);
  }
}
