import { BadGatewayException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { AiProvider, PlanInput, Transcript } from '../ai.types';
import { LLM_TIMEOUT_MS, SYSTEM_PROMPT, buildUserPrompt, extractJson } from './llm-prompt';

export interface OpenAiConfig {
  apiKey: string;
  model: string;
  transcribeModel: string;
  baseUrl?: string;
}

const TRANSCRIBE_TIMEOUT_MS = 5 * 60_000;

export class OpenAiProvider implements AiProvider {
  readonly name = 'openai';
  private readonly base: string;

  constructor(private readonly cfg: OpenAiConfig) {
    this.base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  }

  private async post(url: string, init: RequestInit, timeoutMs: number): Promise<any> {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new BadGatewayException(`OpenAI request failed: ${(err as Error).name === 'TimeoutError' ? 'timed out' : (err as Error).message}`);
    }
    const body = await res.text();
    if (!res.ok) {
      let msg = body.slice(0, 300);
      try {
        msg = JSON.parse(body)?.error?.message ?? msg;
      } catch {
        /* keep raw */
      }
      throw new BadGatewayException(`OpenAI returned ${res.status}: ${msg}`);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new BadGatewayException('OpenAI returned a non-JSON response');
    }
  }

  async planEdits(input: PlanInput): Promise<unknown> {
    const data = await this.post(
      `${this.base}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.cfg.model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(input) },
          ],
        }),
      },
      LLM_TIMEOUT_MS
    );
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new BadGatewayException('OpenAI reply had no content');
    try {
      return extractJson(content);
    } catch (err) {
      throw new BadGatewayException(`OpenAI reply was not valid JSON: ${(err as Error).message}`);
    }
  }

  async transcribe(audioPath: string, options?: { language?: string }): Promise<Transcript> {
    const bytes = await fs.promises.readFile(audioPath);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), path.basename(audioPath));
    form.append('model', this.cfg.transcribeModel);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    if (options?.language) form.append('language', options.language);

    const data = await this.post(`${this.base}/audio/transcriptions`, { method: 'POST', body: form }, TRANSCRIBE_TIMEOUT_MS);
    if (!Array.isArray(data?.segments)) throw new BadGatewayException('OpenAI transcription returned no segments');
    return {
      language: typeof data.language === 'string' ? data.language : undefined,
      segments: data.segments
        .filter((s: any) => typeof s?.text === 'string' && Number.isFinite(s.start) && Number.isFinite(s.end))
        .map((s: any) => ({ start: Number(s.start), end: Number(s.end), text: String(s.text) })),
    };
  }
}
