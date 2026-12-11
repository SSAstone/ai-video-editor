import { BadGatewayException } from '@nestjs/common';
import { AiProvider, PlanInput } from '../ai.types';
import { LLM_TIMEOUT_MS, SYSTEM_PROMPT, buildUserPrompt, extractJson } from './llm-prompt';

export interface GeminiConfig {
  apiKey: string;
  model: string;
  baseUrl?: string;
}

/** Gemini planning only; it does not implement `transcribe` (the API requires a different upload flow). */
export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly base: string;

  constructor(private readonly cfg: GeminiConfig) {
    this.base = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  }

  async planEdits(input: PlanInput): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/models/${encodeURIComponent(this.cfg.model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.cfg.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: buildUserPrompt(input) }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      });
    } catch (err) {
      throw new BadGatewayException(`Gemini request failed: ${(err as Error).name === 'TimeoutError' ? 'timed out' : (err as Error).message}`);
    }
    const body = await res.text();
    if (!res.ok) {
      let msg = body.slice(0, 300);
      try {
        msg = JSON.parse(body)?.error?.message ?? msg;
      } catch {
        /* keep raw */
      }
      throw new BadGatewayException(`Gemini returned ${res.status}: ${msg}`);
    }
    let text: unknown;
    try {
      text = JSON.parse(body)?.candidates?.[0]?.content?.parts?.[0]?.text;
    } catch {
      throw new BadGatewayException('Gemini returned a non-JSON response');
    }
    if (typeof text !== 'string') throw new BadGatewayException('Gemini reply had no content (it may have been blocked)');
    try {
      return extractJson(text);
    } catch (err) {
      throw new BadGatewayException(`Gemini reply was not valid JSON: ${(err as Error).message}`);
    }
  }
}
