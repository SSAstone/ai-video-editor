import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { resolveFfmpegPath } from './ffmpeg-binaries';
import { SilenceAnalysis, parseSilenceDetect } from '../planning/silence';
import { parseSceneTimes } from '../planning/scenes';

const ANALYSIS_TIMEOUT_MS = 10 * 60_000;
const MAX_STDERR_BYTES = 8 * 1024 * 1024;
/** OpenAI's transcription endpoint rejects bodies above 25 MB. */
export const MAX_TRANSCRIBE_BYTES = 24 * 1024 * 1024;

export interface RunResult {
  code: number | null;
  stderr: string;
}

/** Runs ffmpeg with an argument vector (never a shell string) and collects stderr. */
export function runFfmpeg(binary: string, args: string[], timeoutMs = ANALYSIS_TIMEOUT_MS): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`ffmpeg timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < MAX_STDERR_BYTES) stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`could not start ffmpeg (${binary}): ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

@Injectable()
export class FfmpegAnalysisService {
  private readonly logger = new Logger(FfmpegAnalysisService.name);
  readonly ffmpegPath: string;
  private readonly tempDir: string;

  constructor(config: ConfigService) {
    this.ffmpegPath = resolveFfmpegPath(config.get<string>('FFMPEG_PATH'));
    this.tempDir = path.resolve(process.cwd(), config.get<string>('LOCAL_STORAGE_PATH') || './storage', 'temp');
  }

  async detectSilence(filePath: string, thresholdDb = -30, minSilence = 0.5): Promise<SilenceAnalysis> {
    const run = await runFfmpeg(this.ffmpegPath, [
      '-hide_banner', '-nostdin', '-i', filePath, '-vn',
      '-af', `silencedetect=noise=${thresholdDb}dB:d=${minSilence}`,
      '-f', 'null', '-',
    ]);
    if (run.code !== 0) throw new UnprocessableEntityException(`Audio analysis failed: ${tail(run.stderr)}`);
    const analysis = parseSilenceDetect(run.stderr);
    if (!analysis.hasAudio) throw new UnprocessableEntityException('The media has no audio stream to analyse');
    return analysis;
  }

  async detectScenes(filePath: string, threshold = 0.4): Promise<number[]> {
    const run = await runFfmpeg(this.ffmpegPath, [
      '-hide_banner', '-nostdin', '-i', filePath, '-an',
      '-vf', `select='gt(scene,${threshold})',showinfo`,
      '-f', 'null', '-',
    ]);
    if (run.code !== 0) throw new UnprocessableEntityException(`Scene analysis failed: ${tail(run.stderr)}`);
    return parseSceneTimes(run.stderr);
  }

  /**
   * Extracts [sourceStart, sourceStart + length) of the media's audio as small mono mp3 for
   * transcription, lowering the bitrate until it fits the provider's upload limit.
   * Caller must delete the returned file.
   */
  async extractAudioForTranscription(filePath: string, sourceStart: number, length: number): Promise<string> {
    await fs.promises.mkdir(this.tempDir, { recursive: true });
    const out = path.join(this.tempDir, `ai-${uuidv4()}.mp3`);
    try {
      for (const bitrate of ['48k', '24k', '12k']) {
        const run = await runFfmpeg(this.ffmpegPath, [
          '-hide_banner', '-nostdin', '-y',
          '-ss', String(sourceStart), '-t', String(length), '-i', filePath,
          '-vn', '-ac', '1', '-ar', '16000', '-b:a', bitrate, out,
        ]);
        if (run.code !== 0) {
          if (!/Stream #\d+:\d+.*Audio:/.test(run.stderr)) {
            throw new UnprocessableEntityException('The media has no audio stream to transcribe');
          }
          throw new UnprocessableEntityException(`Audio extraction failed: ${tail(run.stderr)}`);
        }
        const size = (await fs.promises.stat(out)).size;
        if (size > 0 && size <= MAX_TRANSCRIBE_BYTES) return out;
        if (size === 0) throw new UnprocessableEntityException('The selected range contains no audio');
      }
      throw new UnprocessableEntityException(
        'The audio is too long to transcribe in one request (25 MB limit); select a shorter clip'
      );
    } catch (err) {
      await fs.promises.rm(out, { force: true });
      throw err;
    }
  }

  async cleanup(file: string) {
    await fs.promises.rm(file, { force: true }).catch((e) => this.logger.warn(`temp cleanup failed: ${e.message}`));
  }
}

function tail(stderr: string): string {
  return stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400);
}
