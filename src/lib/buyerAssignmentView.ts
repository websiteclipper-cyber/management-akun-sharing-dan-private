import { resolveAssignmentCredentials, type AssignmentCredentialOverride } from './assignmentCredentials';

type AssignmentRecord = Record<string, unknown>;

function asRecord(value: unknown): AssignmentRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as AssignmentRecord;
}

export function serializeBuyerAssignment(
  assignment: AssignmentRecord,
  now = Date.now(),
): AssignmentRecord {
  const { credential_override: override, stock_account: relation, ...publicAssignment } = assignment;
  const stockAccount = asRecord(Array.isArray(relation) ? relation[0] : relation);
  const expiresAt = typeof assignment.expired_at === 'string'
    ? Date.parse(assignment.expired_at)
    : Number.NaN;
  const credentialAvailable = assignment.status === 'active'
    && Number.isFinite(expiresAt)
    && expiresAt > now;

  if (!stockAccount) {
    return { ...publicAssignment, credential_available: false, stock_account: null };
  }

  const credentials = resolveAssignmentCredentials(stockAccount, asRecord(override) as AssignmentCredentialOverride | null);
  return {
    ...publicAssignment,
    credential_available: credentialAvailable,
    stock_account: credentialAvailable
      ? {
          id: stockAccount.id,
          account_identifier: credentials.account_identifier,
          account_type: stockAccount.account_type,
          profile_info: stockAccount.profile_info,
          pin_info: stockAccount.pin_info,
          has_two_factor_secret: Boolean(credentials.two_factor_secret_encrypted),
        }
      : {
          id: stockAccount.id,
          account_type: stockAccount.account_type,
        },
  };
}
