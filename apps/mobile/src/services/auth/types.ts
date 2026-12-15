/** The user as the API returns it. */
export interface AuthUser {
  id: string;
  phone: string;
  email: string | null;
  displayName: string | null;
  roles: ('DRIVER' | 'HOST' | 'ADMIN')[];
  verificationStatus: string;
  createdAt: string;
  updatedAt: string;
}

/** Body of the native login, registration and refresh responses. */
export interface NativeTokens {
  accessToken: string;
  refreshToken: string;
}

export interface NativeAuthResponse extends NativeTokens {
  user: AuthUser;
}

export interface RegisterRequest {
  phone: string;
  password: string;
  email?: string;
  displayName?: string;
}
