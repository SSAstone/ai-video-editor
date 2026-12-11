import { UserRole } from '@ai-video-studio/shared-types';

/** The authenticated principal attached to `request.user` by JwtStrategy. */
export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  avatarUrl?: string | null;
}
