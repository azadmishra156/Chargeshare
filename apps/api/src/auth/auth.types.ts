import type { UserRole } from '@prisma/client';

export interface AccessTokenPayload {
  sub: string;
  roles: UserRole[];
  sid: string;
}

export interface AuthenticatedUser {
  id: string;
  roles: UserRole[];
  sessionId: string;
}

export interface PublicUser {
  id: string;
  phone: string;
  email: string | null;
  displayName: string | null;
  roles: UserRole[];
  verificationStatus: string;
  createdAt: Date;
  updatedAt: Date;
}
