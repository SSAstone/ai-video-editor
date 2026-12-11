import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProvider } from '../ai.types';
import { GeminiProvider } from './gemini.provider';
import { LocalAiProvider } from './local.provider';
import { OpenAiProvider } from './openai.provider';

/** Resolves AI_PROVIDER to an implementation, or to a clear 503 when none is usable. */
@Injectable()
export class AiProviderRegistry {
  private readonly provider: AiProvider | null;
  private readonly unavailableReason: string;
  readonly providerName: string;

  constructor(config: ConfigService) {
    this.providerName = config.get<string>('AI_PROVIDER') || 'none';
    let provider: AiProvider | null = null;
    let reason = 'AI provider not configured (AI_PROVIDER=none)';

    switch (this.providerName) {
      case 'local':
        provider = new LocalAiProvider();
        break;
      case 'openai': {
        const apiKey = config.get<string>('OPENAI_API_KEY');
        if (!apiKey) reason = 'AI provider not configured: AI_PROVIDER=openai but OPENAI_API_KEY is empty';
        else {
          provider = new OpenAiProvider({
            apiKey,
            model: config.get<string>('OPENAI_MODEL') || 'gpt-4o-mini',
            transcribeModel: config.get<string>('OPENAI_TRANSCRIBE_MODEL') || 'whisper-1',
            baseUrl: config.get<string>('OPENAI_BASE_URL') || undefined,
          });
        }
        break;
      }
      case 'gemini': {
        const apiKey = config.get<string>('GEMINI_API_KEY');
        if (!apiKey) reason = 'AI provider not configured: AI_PROVIDER=gemini but GEMINI_API_KEY is empty';
        else {
          provider = new GeminiProvider({
            apiKey,
            model: config.get<string>('GEMINI_MODEL') || 'gemini-1.5-flash',
            baseUrl: config.get<string>('GEMINI_BASE_URL') || undefined,
          });
        }
        break;
      }
      default:
        break;
    }
    this.provider = provider;
    this.unavailableReason = reason;
  }

  /** Throws 503 when no provider is configured. */
  get(): AiProvider {
    if (!this.provider) throw new ServiceUnavailableException(this.unavailableReason);
    return this.provider;
  }

  /** Throws 503 when the configured provider cannot transcribe. */
  getTranscriber(): AiProvider & Required<Pick<AiProvider, 'transcribe'>> {
    const p = this.get();
    if (!p.transcribe) {
      throw new ServiceUnavailableException(
        `The configured AI provider "${p.name}" cannot transcribe audio; set AI_PROVIDER=openai for automatic subtitles`
      );
    }
    return p as AiProvider & Required<Pick<AiProvider, 'transcribe'>>;
  }
}
