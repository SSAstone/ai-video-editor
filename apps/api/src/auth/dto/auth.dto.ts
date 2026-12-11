import { IsEmail, IsString, MaxLength, MinLength, Matches } from 'class-validator';
import { Transform } from 'class-transformer';

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class RegisterRequestDto {
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/[A-Za-z]/, { message: 'password must contain a letter' })
  @Matches(/\d/, { message: 'password must contain a number' })
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fullName!: string;
}

export class LoginRequestDto {
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  @IsString()
  @MaxLength(128)
  password!: string;
}

export class RefreshRequestDto {
  @IsString()
  @MaxLength(512)
  refreshToken!: string;
}

export class EmailRequestDto {
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;
}

export class TokenRequestDto {
  @IsString()
  @MaxLength(512)
  token!: string;
}

export class ResetPasswordRequestDto {
  @IsString()
  @MaxLength(512)
  token!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/[A-Za-z]/, { message: 'password must contain a letter' })
  @Matches(/\d/, { message: 'password must contain a number' })
  newPassword!: string;
}
