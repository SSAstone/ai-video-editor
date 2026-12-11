import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { AuthSession, UserRole, WorkspaceRole } from '@ai-video-studio/shared-types';
import { DatabaseService, DbExecutor } from '../database/database.service';
import { authTokens, users, workspaceMembers, workspaces } from '../database/schema';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { MailService } from '../mail/mail.service';
import { LoginRequestDto, RegisterRequestDto } from './dto/auth.dto';

const BCRYPT_COST = 12;
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const newOpaqueToken = () => randomBytes(32).toString('base64url');

type UserRow = typeof users.$inferSelect;

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly workspacesService: WorkspacesService,
    private readonly mailService: MailService
  ) {}

  private get db() {
    return this.databaseService.db;
  }

  async register(dto: RegisterRequestDto): Promise<AuthSession> {
    const [existing] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, dto.email)).limit(1);
    if (existing) throw new ConflictException('An account with this email already exists');

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    const firstName = dto.fullName.trim().split(/\s+/)[0];

    let user!: UserRow;
    let workspaceId!: string;
    try {
      await this.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(users)
          .values({ email: dto.email, fullName: dto.fullName.trim(), passwordHash, role: UserRole.USER, isEmailVerified: false })
          .returning();
        user = created;
        const ws = await this.workspacesService.createWorkspaceInTx(
          tx as unknown as DbExecutor,
          created.id,
          `${firstName}'s Workspace`
        );
        workspaceId = ws.id;
      });
    } catch (err: unknown) {
      // unique violation → concurrent registration with same email
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictException('An account with this email already exists');
      }
      throw err;
    }

    await this.sendVerificationEmail(user);
    return this.createSession(user, workspaceId);
  }

  async login(dto: LoginRequestDto): Promise<AuthSession> {
    const [user] = await this.db.select().from(users).where(eq(users.email, dto.email)).limit(1);
    // Always run bcrypt to keep timing uniform whether or not the account exists
    const hash = user?.passwordHash ?? '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali';
    const ok = await bcrypt.compare(dto.password, hash);
    if (!user || !ok) throw new UnauthorizedException('Invalid email or password');

    if (this.configService.get<boolean>('REQUIRE_EMAIL_VERIFICATION') && !user.isEmailVerified) {
      throw new ForbiddenException('Please verify your email address before signing in');
    }
    return this.createSession(user);
  }

  async refresh(rawToken: string): Promise<AuthSession> {
    const hash = sha256(rawToken);
    const [token] = await this.db
      .select()
      .from(authTokens)
      .where(and(eq(authTokens.tokenHash, hash), eq(authTokens.type, 'refresh')))
      .limit(1);
    if (!token) throw new UnauthorizedException('Invalid or expired refresh token');

    if (token.revokedAt) {
      // Reuse of an already-rotated token ⇒ assume theft, kill every session of this user
      await this.revokeAllRefreshTokens(token.userId);
      throw new UnauthorizedException('Refresh token was already used');
    }
    if (token.expiresAt <= new Date()) throw new UnauthorizedException('Invalid or expired refresh token');

    const [user] = await this.db.select().from(users).where(eq(users.id, token.userId)).limit(1);
    if (!user) throw new UnauthorizedException('User not found');

    await this.db.update(authTokens).set({ revokedAt: new Date() }).where(eq(authTokens.id, token.id));
    return this.createSession(user, token.workspaceId ?? undefined);
  }

  async logout(rawToken: string): Promise<void> {
    await this.db
      .update(authTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(authTokens.tokenHash, sha256(rawToken)), eq(authTokens.type, 'refresh'), isNull(authTokens.revokedAt)));
  }

  async verifyEmail(rawToken: string): Promise<void> {
    const token = await this.consumeToken('email_verify', rawToken);
    await this.db.update(users).set({ isEmailVerified: true, updatedAt: new Date() }).where(eq(users.id, token.userId));
  }

  async resendVerification(email: string): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (user && !user.isEmailVerified) await this.sendVerificationEmail(user);
  }

  /** Never reveals whether the address exists. */
  async forgotPassword(email: string): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) return;
    const raw = await this.issueToken(user.id, 'password_reset', PASSWORD_RESET_TTL_MS);
    await this.mailService.send({
      to: user.email,
      subject: 'Reset your password',
      text: `Use this token to reset your password (valid 1 hour): ${raw}\n${this.webUrl()}/reset-password?token=${raw}`,
    });
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const token = await this.consumeToken('password_reset', rawToken);
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
    await this.db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, token.userId));
    await this.revokeAllRefreshTokens(token.userId);
  }

  // ───────────────────────── internals ─────────────────────────

  private webUrl() {
    return (this.configService.get<string>('CORS_ORIGINS') ?? 'http://localhost:3000').split(',')[0].trim();
  }

  private async sendVerificationEmail(user: UserRow) {
    const raw = await this.issueToken(user.id, 'email_verify', EMAIL_VERIFY_TTL_MS);
    await this.mailService.send({
      to: user.email,
      subject: 'Verify your email address',
      text: `Welcome! Verify your email with this token: ${raw}\n${this.webUrl()}/verify-email?token=${raw}`,
    });
  }

  private async issueToken(userId: string, type: string, ttlMs: number, workspaceId?: string) {
    const raw = newOpaqueToken();
    await this.db.insert(authTokens).values({
      userId,
      type,
      tokenHash: sha256(raw),
      workspaceId: workspaceId ?? null,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return raw;
  }

  private async consumeToken(type: string, rawToken: string) {
    const [token] = await this.db
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(authTokens.tokenHash, sha256(rawToken)),
          eq(authTokens.type, type),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date())
        )
      )
      .returning();
    if (!token) throw new BadRequestException('Token is invalid or has expired');
    return token;
  }

  private async revokeAllRefreshTokens(userId: string) {
    await this.db
      .update(authTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(authTokens.userId, userId), eq(authTokens.type, 'refresh'), isNull(authTokens.revokedAt)));
  }

  private async resolveWorkspace(userId: string, preferredId?: string) {
    const memberships = await this.db
      .select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(workspaces.createdAt);
    const chosen = memberships.find((m) => m.id === preferredId) ?? memberships[0];
    if (!chosen) throw new ForbiddenException('Account has no workspace');
    return chosen;
  }

  private async createSession(user: UserRow, preferredWorkspaceId?: string): Promise<AuthSession> {
    const workspace = await this.resolveWorkspace(user.id, preferredWorkspaceId);
    const accessToken = this.jwtService.sign({ sub: user.id, email: user.email, role: user.role });
    const ttlDays = this.configService.get<number>('JWT_REFRESH_EXPIRATION_DAYS') ?? 7;
    const refreshToken = await this.issueToken(user.id, 'refresh', ttlDays * 86_400_000, workspace.id);
    const expiresIn = Math.floor(((this.jwtService.decode(accessToken) as { exp: number }).exp * 1000 - Date.now()) / 1000);

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role as UserRole,
        avatarUrl: user.avatarUrl ?? undefined,
        isEmailVerified: user.isEmailVerified,
      },
      currentWorkspace: { id: workspace.id, name: workspace.name, role: workspace.role as WorkspaceRole },
      tokens: { accessToken, refreshToken, expiresIn },
    };
  }
}
