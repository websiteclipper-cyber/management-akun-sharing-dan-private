export interface AssignmentCredentialOverride {
  account_identifier?: string;
  account_secret_encrypted?: string | null;
  two_factor_secret_encrypted?: string | null;
}

export function resolveAssignmentCredentials(
  stockAccount: AssignmentCredentialOverride,
  override: AssignmentCredentialOverride | null | undefined,
) {
  return {
    account_identifier: override?.account_identifier ?? stockAccount.account_identifier,
    account_secret_encrypted: override?.account_secret_encrypted ?? stockAccount.account_secret_encrypted,
    two_factor_secret_encrypted: override?.two_factor_secret_encrypted === undefined
      ? stockAccount.two_factor_secret_encrypted
      : override.two_factor_secret_encrypted,
  };
}

export interface AdminOrderCredential {
  id: number;
  updatedAt: string;
  accountIdentifier: string;
  hasTwoFactor: boolean;
  password?: string;
  profileInfo?: string | null;
  pinInfo?: string | null;
}
