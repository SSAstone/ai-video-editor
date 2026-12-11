import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ChangePlanDto {
  @IsString()
  @MaxLength(50)
  planCode!: string;
}

export class GrantCreditsDto {
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}
