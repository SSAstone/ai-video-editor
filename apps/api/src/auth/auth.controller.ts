import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiResponse } from '@ai-video-studio/shared-types';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from './decorators/auth.decorators';
import { AuthUser } from './auth.types';
import {
  EmailRequestDto,
  LoginRequestDto,
  RefreshRequestDto,
  RegisterRequestDto,
  ResetPasswordRequestDto,
  TokenRequestDto,
} from './dto/auth.dto';

// Auth endpoints get a much tighter rate limit than the global default (brute-force protection)
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth')
@Throttle(AUTH_THROTTLE)
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(@Body() dto: RegisterRequestDto): Promise<ApiResponse> {
    return { success: true, data: await this.authService.register(dto), message: 'Account created successfully' };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginRequestDto): Promise<ApiResponse> {
    return { success: true, data: await this.authService.login(dto), message: 'Logged in successfully' };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshRequestDto): Promise<ApiResponse> {
    return { success: true, data: await this.authService.refresh(dto.refreshToken), message: 'Token refreshed successfully' };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Body() dto: RefreshRequestDto): Promise<ApiResponse> {
    await this.authService.logout(dto.refreshToken);
    return { success: true, message: 'Logged out' };
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() dto: TokenRequestDto): Promise<ApiResponse> {
    await this.authService.verifyEmail(dto.token);
    return { success: true, message: 'Email verified' };
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  async resendVerification(@Body() dto: EmailRequestDto): Promise<ApiResponse> {
    await this.authService.resendVerification(dto.email);
    return { success: true, message: 'If the account exists and is unverified, a new email was sent' };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: EmailRequestDto): Promise<ApiResponse> {
    await this.authService.forgotPassword(dto.email);
    return { success: true, message: 'If the account exists, a reset email was sent' };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordRequestDto): Promise<ApiResponse> {
    await this.authService.resetPassword(dto.token, dto.newPassword);
    return { success: true, message: 'Password updated. Please sign in again.' };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getProfile(@CurrentUser() user: AuthUser): Promise<ApiResponse> {
    return { success: true, data: user };
  }
}
