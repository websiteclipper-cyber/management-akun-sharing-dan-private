import { createHash, randomBytes } from 'node:crypto';

export function hashResellerResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createResellerResetToken(): string {
  return randomBytes(32).toString('hex');
}
