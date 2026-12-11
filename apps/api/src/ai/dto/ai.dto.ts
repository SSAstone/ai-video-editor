import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class GeneratePlanDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  prompt!: string;

  /** Optional focus: clips the edit should apply to. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  selectedClipIds?: string[];
}

export class GenerateSubtitlesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  clipIds?: string[];

  /** ISO-639-1 hint for the transcriber, e.g. "en", "bn". */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2,3}$/)
  language?: string;
}
