/**
 * Pure FFmpeg command builder: (timeline + resolved media + settings) -> ffmpeg arguments.
 *
 * No I/O happens here (the text files that drawtext needs are returned as data and written by the
 * caller), which keeps the whole graph logic unit-testable.
 *
 * Coordinate / layering conventions (they mirror the editor preview):
 *  - transform.x / transform.y are pixel offsets from the canvas centre, expressed in *timeline*
 *    pixels and scaled to the output resolution.
 *  - transform.scale = 1 fits the media into the canvas (video: contain, image: cover, like the
 *    preview). Text font sizes are defined for a 1080px high canvas and scale with output height.
 *  - Layers are painted by ascending transform.zIndex, then ascending track index, then start time,
 *    so a higher track index (e.g. the default text track) paints on top.
 */
import type { Clip, Timeline, Track } from '@ai-video-studio/video-schema';

export class RenderBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderBuildError';
  }
}

export interface ResolvedMedia {
  /** Absolute path of the source file. */
  path: string;
  kind: 'video' | 'audio' | 'image';
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface RenderSettings {
  width: number;
  height: number;
  fps: number;
  crf: number;
  preset: string;
  videoBitrateKbps?: number;
  audioBitrateKbps: number;
}

export interface BuildInput {
  timeline: Timeline;
  settings: RenderSettings;
  /** Keyed by media_assets.id */
  media: Record<string, ResolvedMedia>;
  /** Font file for drawtext; required only if the timeline contains text clips. */
  fontPath?: string;
  /** Directory where the caller will write `textFiles`. */
  textDir: string;
  outputPath: string;
}

export interface BuildResult {
  args: string[];
  filterComplex: string;
  textFiles: { path: string; content: string }[];
  warnings: string[];
  durationSec: number;
  totalFrames: number;
}

export const QUALITY_PRESETS = {
  fast: { crf: 28, preset: 'veryfast' },
  balanced: { crf: 23, preset: 'fast' },
  high: { crf: 18, preset: 'medium' },
} as const;

const AUDIO_RATE = 44100;
const FADE_TRANSITIONS = new Set(['fade', 'crossfade', 'dissolve']);

// ---------------------------------------------------------------------------------------------
// Small helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/** Formats a number for a filter expression (never exponent notation, trimmed). */
export function num(value: number): string {
  if (!Number.isFinite(value)) throw new RenderBuildError(`Non-finite number in render plan: ${value}`);
  return String(Number(value.toFixed(4)));
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** Single-quotes a filter option value so `, : ; [ ]` lose their special meaning. */
export function quoteFilterValue(value: string): string {
  if (/['\\\n\r]/.test(value)) {
    throw new RenderBuildError(`Unsupported character in filter value: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

/** atempo only accepts 0.5..2.0 per instance; chain instances to reach any speed. */
export function atempoChain(speed: number): string[] {
  if (!(speed > 0)) throw new RenderBuildError(`Invalid speed: ${speed}`);
  const parts: string[] = [];
  let remaining = speed;
  while (remaining > 2 + 1e-9) {
    parts.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5 - 1e-9) {
    parts.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 1e-9) parts.push(`atempo=${num(remaining)}`);
  return parts;
}

const NAMED_COLORS = new Set([
  'black', 'white', 'red', 'green', 'blue', 'yellow', 'cyan', 'magenta', 'orange', 'purple', 'pink',
  'gray', 'grey', 'brown', 'lime', 'navy', 'teal', 'silver', 'gold',
]);

/** Converts a CSS-ish colour into ffmpeg's `0xRRGGBB` + alpha. Returns null if unsupported. */
export function parseColor(input: string | undefined): { rgb: string; alpha: number } | null {
  if (!input) return null;
  const c = input.trim().toLowerCase();
  if (c === 'transparent') return { rgb: '0x000000', alpha: 0 };
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) {
    const [r, g, b] = m[1].split('');
    return { rgb: `0x${r}${r}${g}${g}${b}${b}`.toUpperCase().replace(/^0X/, '0x'), alpha: 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(c);
  if (m) {
    return {
      rgb: `0x${m[1].toUpperCase()}`,
      alpha: m[2] ? Math.round((parseInt(m[2], 16) / 255) * 1000) / 1000 : 1,
    };
  }
  m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9.]+)\s*)?\)$/.exec(c);
  if (m) {
    const hex = [m[1], m[2], m[3]]
      .map((v) => Math.min(255, parseInt(v, 10)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    const alpha = m[4] === undefined ? 1 : Math.max(0, Math.min(1, parseFloat(m[4])));
    return { rgb: `0x${hex}`, alpha };
  }
  if (NAMED_COLORS.has(c)) return { rgb: c, alpha: 1 };
  return null;
}

function colorWithAlpha(color: { rgb: string; alpha: number }, extraAlpha = 1): string {
  const a = Math.max(0, Math.min(1, color.alpha * extraAlpha));
  return a >= 0.999 ? color.rgb : `${color.rgb}@${num(a)}`;
}

/** Duration of the output = end of the last clip on a visible track. */
export function getTimelineDuration(timeline: Timeline): number {
  let end = 0;
  for (const track of timeline.tracks) {
    if (track.isVisible === false) continue;
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}

/** Maps an editor effect to an ffmpeg video filter. `null` = unsupported, '' = no-op. */
export function effectFilter(type: string, value: number): string | null {
  switch (type) {
    case 'brightness':
      return `colorchannelmixer=rr=${num(value)}:gg=${num(value)}:bb=${num(value)}`;
    case 'contrast':
      return `eq=contrast=${num(value)}`;
    case 'saturation':
      return `eq=saturation=${num(value)}`;
    case 'blur':
      return value > 0 ? `gblur=sigma=${num(value)}` : '';
    case 'grayscale':
      return `hue=s=${num(1 - Math.max(0, Math.min(1, value)))}`;
    case 'sepia': {
      const v = Math.max(0, Math.min(1, value));
      const mix = (id: number, sep: number) => num(id * (1 - v) + sep * v);
      return (
        `colorchannelmixer=rr=${mix(1, 0.393)}:rg=${mix(0, 0.769)}:rb=${mix(0, 0.189)}` +
        `:gr=${mix(0, 0.349)}:gg=${mix(1, 0.686)}:gb=${mix(0, 0.168)}` +
        `:br=${mix(0, 0.272)}:bg=${mix(0, 0.534)}:bb=${mix(1, 0.131)}`
      );
    }
    case 'invert':
      return value > 0 ? 'negate' : '';
    case 'hue_rotate':
      return `hue=h=${num(value)}`;
    case 'vignette':
      return `vignette=angle=${num(Math.max(0, Math.min(1, value)) * (Math.PI / 2))}`;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------------------------

interface Layer {
  clip: Clip;
  track: Track;
  order: number;
}

export function buildRenderCommand(input: BuildInput): BuildResult {
  const { timeline, settings, media } = input;
  const W = even(settings.width);
  const H = even(settings.height);
  const fps = settings.fps;
  const ratio = W / timeline.width;
  const fontScale = H / 1080;

  const warnings: string[] = [];
  const warned = new Set<string>();
  const warnOnce = (msg: string) => {
    if (!warned.has(msg)) {
      warned.add(msg);
      warnings.push(msg);
    }
  };

  const D = getTimelineDuration(timeline);
  if (!(D > 0)) throw new RenderBuildError('Timeline has no clips on visible tracks - nothing to render');

  const inputs: string[][] = [];
  const addInput = (args: string[]): number => inputs.push(args) - 1;
  const textFiles: { path: string; content: string }[] = [];
  const graph: string[] = [];
  const videoInputOf = new Map<string, number>();

  const bg = parseColor(timeline.backgroundColor);
  if (!bg) warnOnce(`Background colour "${timeline.backgroundColor}" is not supported; using black`);
  graph.push(`color=c=${bg ? bg.rgb : 'black'}:s=${W}x${H}:r=${fps}:d=${num(D)},format=yuv420p[base]`);

  // --- collect layers --------------------------------------------------------------------------
  const layers: Layer[] = [];
  const audioLayers: Layer[] = [];
  let order = 0;
  for (const track of timeline.tracks) {
    if (track.isVisible === false) continue;
    for (const clip of track.clips) {
      const layer = { clip, track, order: order++ };
      if (clip.type === 'audio') {
        audioLayers.push(layer);
      } else {
        layers.push(layer);
        if (clip.type === 'video') audioLayers.push(layer);
      }
    }
  }
  layers.sort(
    (a, b) =>
      a.clip.transform.zIndex - b.clip.transform.zIndex ||
      a.track.index - b.track.index ||
      a.clip.start - b.clip.start ||
      a.order - b.order
  );

  const requireMedia = (clip: Clip, expected: ResolvedMedia['kind']): ResolvedMedia => {
    if (!clip.mediaId) throw new RenderBuildError(`Clip "${clip.name}" (${clip.id}) has no mediaId`);
    const m = media[clip.mediaId];
    if (!m) throw new RenderBuildError(`Media ${clip.mediaId} for clip "${clip.name}" was not resolved`);
    if (m.kind !== expected) {
      throw new RenderBuildError(`Clip "${clip.name}" is a ${clip.type} clip but its media is ${m.kind}`);
    }
    return m;
  };

  const resolveFades = (clip: Clip) => {
    let fadeIn = 0;
    let fadeOut = 0;
    for (const [dir, tr] of [['in', clip.transitionIn], ['out', clip.transitionOut]] as const) {
      if (!tr || tr.type === 'none') continue;
      if (FADE_TRANSITIONS.has(tr.type)) {
        const d = Math.min(tr.duration, clip.duration);
        if (dir === 'in') fadeIn = d;
        else fadeOut = d;
      } else {
        warnOnce(`Transition "${tr.type}" is not supported by the renderer and was skipped (clip "${clip.name}")`);
      }
    }
    return { fadeIn, fadeOut };
  };

  // --- text layer ------------------------------------------------------------------------------
  let textCounter = 0;
  const textFilters = (clip: Clip): string[] => {
    const cfg = clip.text;
    const lines = (cfg?.content ?? '').split(/\r?\n/);
    if (!cfg || lines.every((l) => l.trim() === '')) {
      warnOnce(`Text clip "${clip.name}" has no content and was skipped`);
      return [];
    }
    if (!input.fontPath) {
      throw new RenderBuildError('Timeline contains text but no usable font was found. Set FONT_PATH to a .ttf/.otf file.');
    }
    const t = clip.transform;
    const { fadeIn, fadeOut } = resolveFades(clip);
    const start = clip.start;
    const end = clip.start + clip.duration;

    if (t.rotation !== 0) warnOnce('Rotation is not supported for text clips and was ignored');
    if (cfg.letterSpacing) warnOnce('Letter spacing is not supported for text clips and was ignored');
    if (cfg.borderRadius > 4) warnOnce('Rounded text backgrounds are not supported; a square box is used');
    if (cfg.shadowBlur > 0) warnOnce('Text shadow blur is not supported; a hard shadow is used');
    if (cfg.fontStyle === 'italic') warnOnce('Italic text is not supported; the regular configured font is used');
    warnOnce('Text always uses the font configured by FONT_PATH (per-clip font family / weight are not applied)');

    const fontSize = Math.max(6, Math.round(cfg.fontSize * fontScale * t.scale));
    const step = fontSize * cfg.lineHeight;
    const color = parseColor(cfg.color) ?? { rgb: 'white', alpha: 1 };
    const box = parseColor(cfg.backgroundColor);
    const stroke = cfg.strokeWidth > 0 ? parseColor(cfg.strokeColor ?? '#000000') : null;
    const shadow = cfg.shadowColor || cfg.shadowOffsetX || cfg.shadowOffsetY || cfg.shadowBlur ? parseColor(cfg.shadowColor ?? '#000000') : null;
    const cx = W / 2 + t.x * ratio;
    const cy = H / 2 + t.y * ratio;
    const margin = Math.round(W * 0.05);

    let alpha = '';
    if (t.opacity < 1 || fadeIn > 0 || fadeOut > 0) {
      const parts = [num(t.opacity)];
      if (fadeIn > 0) parts.push(`min(1,max(0,(t-${num(start)})/${num(fadeIn)}))`);
      if (fadeOut > 0) parts.push(`min(1,max(0,(${num(end)}-t)/${num(fadeOut)}))`);
      alpha = `:alpha=${quoteFilterValue(parts.join('*'))}`;
    }

    const out: string[] = [];
    lines.forEach((line, i) => {
      if (line.trim() === '') return;
      const file = `${input.textDir}/text_${textCounter++}.txt`;
      textFiles.push({ path: file, content: line });
      const lineCenterY = cy + (i - (lines.length - 1) / 2) * step;
      const x =
        cfg.textAlign === 'left'
          ? num(margin + t.x * ratio)
          : cfg.textAlign === 'right'
            ? `${num(W - margin + t.x * ratio)}-text_w`
            : `${num(cx)}-text_w/2`;
      let f =
        `drawtext=fontfile=${quoteFilterValue(input.fontPath!)}:textfile=${quoteFilterValue(file)}:expansion=none` +
        `:fontsize=${fontSize}:fontcolor=${colorWithAlpha(color)}` +
        `:x=${quoteFilterValue(x)}:y=${quoteFilterValue(`${num(lineCenterY)}-line_h/2`)}`;
      if (box && box.alpha > 0) {
        f += `:box=1:boxcolor=${colorWithAlpha(box)}:boxborderw=${Math.round(cfg.padding * fontScale)}`;
      }
      if (stroke) f += `:borderw=${num(cfg.strokeWidth * fontScale)}:bordercolor=${colorWithAlpha(stroke)}`;
      if (shadow) {
        f += `:shadowx=${num(cfg.shadowOffsetX)}:shadowy=${num(cfg.shadowOffsetY)}:shadowcolor=${colorWithAlpha(shadow)}`;
      }
      f += `${alpha}:enable=${quoteFilterValue(`between(t,${num(start)},${num(end)})`)}`;
      out.push(f);
    });
    return out;
  };

  // --- visual layers ---------------------------------------------------------------------------
  let stage = 'base';
  let stageCount = 0;
  const nextStage = () => `s${++stageCount}`;

  for (const { clip } of layers) {
    if (clip.type === 'text') {
      const filters = textFilters(clip);
      if (filters.length) {
        const out = nextStage();
        graph.push(`[${stage}]${filters.join(',')}[${out}]`);
        stage = out;
      }
      continue;
    }

    const start = clip.start;
    const end = clip.start + clip.duration;
    const dur = clip.duration;
    const t = clip.transform;
    const dx = t.x * ratio;
    const dy = t.y * ratio;
    const { fadeIn, fadeOut } = resolveFades(clip);

    const kind: ResolvedMedia['kind'] = clip.type === 'image' ? 'image' : 'video';
    const m = requireMedia(clip, kind);
    if (kind === 'video' && !m.hasVideo) {
      throw new RenderBuildError(`Media for clip "${clip.name}" has no video stream`);
    }
    const speed = kind === 'video' ? clip.audio.speed : 1;
    if (kind === 'image' && clip.audio.speed !== 1) warnOnce('Speed is ignored for image clips');

    const idx =
      kind === 'video'
        ? addInput(['-ss', num(clip.sourceStart), '-t', num(dur * speed), '-i', m.path])
        : addInput(['-loop', '1', '-framerate', String(fps), '-t', num(dur), '-i', m.path]);
    videoInputOf.set(clip.id, idx);

    const chain: string[] = [];
    if (kind === 'video') {
      chain.push('setpts=PTS-STARTPTS');
      if (speed !== 1) chain.push(`setpts=PTS/${num(speed)}`);
    }
    chain.push(`fps=${fps}`);

    const boxW = even(W * t.scale);
    const boxH = even(H * t.scale);
    if (kind === 'video') {
      chain.push(`scale=w=${boxW}:h=${boxH}:force_original_aspect_ratio=decrease:force_divisible_by=2`);
    } else {
      chain.push(`scale=w=${boxW}:h=${boxH}:force_original_aspect_ratio=increase:force_divisible_by=2`);
      chain.push(`crop=w=${boxW}:h=${boxH}`);
    }
    if ((t.scaleX !== undefined && t.scaleX !== 1) || (t.scaleY !== undefined && t.scaleY !== 1)) {
      chain.push(
        `scale=w='max(2,trunc(iw*${num(t.scaleX ?? 1)}/2)*2)':h='max(2,trunc(ih*${num(t.scaleY ?? 1)}/2)*2)'`
      );
    }

    for (const fx of clip.effects) {
      if (!fx.enabled) continue;
      const f = effectFilter(fx.type, fx.value);
      if (f === null) warnOnce(`Effect "${fx.type}" is not supported by the renderer and was skipped`);
      else if (f) chain.push(f);
    }

    if (kind === 'video') {
      // source shorter than its slot: freeze the last frame instead of leaving a hole
      chain.push(`tpad=stop_mode=clone:stop_duration=${num(dur)}`);
      chain.push(`trim=duration=${num(dur)}`);
      chain.push('setpts=PTS-STARTPTS');
    }
    chain.push('setsar=1');

    if (t.rotation !== 0 || t.opacity < 1 || fadeIn > 0 || fadeOut > 0) {
      chain.push('format=rgba');
      if (t.rotation !== 0) {
        const rad = num((t.rotation * Math.PI) / 180);
        chain.push(`rotate=a=${rad}:ow='rotw(${rad})':oh='roth(${rad})':c=none`);
      }
      if (fadeIn > 0) chain.push(`fade=t=in:st=0:d=${num(fadeIn)}:alpha=1`);
      if (fadeOut > 0) chain.push(`fade=t=out:st=${num(Math.max(0, dur - fadeOut))}:d=${num(fadeOut)}:alpha=1`);
      if (t.opacity < 1) chain.push(`colorchannelmixer=aa=${num(t.opacity)}`);
    }
    chain.push(`setpts=PTS-STARTPTS+${num(start)}/TB`);

    const vLabel = `v${idx}`;
    graph.push(`[${idx}:v]${chain.join(',')}[${vLabel}]`);
    const out = nextStage();
    graph.push(
      `[${stage}][${vLabel}]overlay=x='(main_w-overlay_w)/2+${num(dx)}':y='(main_h-overlay_h)/2+${num(dy)}'` +
        `:eof_action=pass:format=yuv420:enable='between(t,${num(start)},${num(end)})'[${out}]`
    );
    stage = out;
  }
  graph.push(`[${stage}]format=yuv420p[vout]`);

  // --- audio -----------------------------------------------------------------------------------
  graph.push(`anullsrc=r=${AUDIO_RATE}:cl=stereo:d=${num(D)}[abase]`);
  const audioLabels: string[] = ['[abase]'];
  for (const { clip, track } of audioLayers) {
    if (track.isMuted || clip.audio.muted) continue;
    const a = clip.audio;
    const dur = clip.duration;
    let idx: number;
    if (clip.type === 'audio') {
      // audio clips may also point at a video file (its audio stream is used)
      const m = clip.mediaId ? media[clip.mediaId] : undefined;
      if (!m) throw new RenderBuildError(`Audio clip "${clip.name}" has no resolved media`);
      if (m.kind === 'image') throw new RenderBuildError(`Audio clip "${clip.name}" points at an image`);
      if (!m.hasAudio) throw new RenderBuildError(`Media for clip "${clip.name}" has no audio stream`);
      idx = addInput(['-ss', num(clip.sourceStart), '-t', num(dur * a.speed), '-i', m.path]);
    } else {
      const m = media[clip.mediaId ?? ''];
      if (!m || !m.hasAudio) continue; // video without an audio stream: silent, nothing to mix
      idx = videoInputOf.get(clip.id)!;
    }

    const chain: string[] = [
      'asetpts=PTS-STARTPTS',
      `aformat=sample_fmts=fltp:sample_rates=${AUDIO_RATE}:channel_layouts=stereo`,
      ...atempoChain(a.speed),
      // source shorter than its slot: pad with silence, never longer than the slot
      `apad=whole_dur=${num(dur)}`,
      `atrim=duration=${num(dur)}`,
      'asetpts=PTS-STARTPTS',
    ];
    if (a.volume !== 1) chain.push(`volume=${num(a.volume)}`);
    if (a.fadeInDuration > 0) chain.push(`afade=t=in:st=0:d=${num(Math.min(a.fadeInDuration, dur))}`);
    if (a.fadeOutDuration > 0) {
      const d = Math.min(a.fadeOutDuration, dur);
      chain.push(`afade=t=out:st=${num(dur - d)}:d=${num(d)}`);
    }
    if (a.pan !== 0) {
      const l = num(Math.min(1, 1 - a.pan));
      const r = num(Math.min(1, 1 + a.pan));
      chain.push(`pan=stereo|c0=${l}*c0|c1=${r}*c1`);
    }
    const delayMs = Math.round(clip.start * 1000);
    if (delayMs > 0) chain.push(`adelay=${delayMs}|${delayMs}`);
    const label = `a${audioLabels.length}`;
    graph.push(`[${idx}:a]${chain.join(',')}[${label}]`);
    audioLabels.push(`[${label}]`);
  }
  if (audioLabels.length > 1) {
    graph.push(
      `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=first:dropout_transition=0:normalize=0,` +
        `alimiter=limit=0.97[aout]`
    );
  } else {
    graph.push('[abase]anull[aout]');
  }

  // --- command line ----------------------------------------------------------------------------
  const filterComplex = graph.join(';');
  const args: string[] = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'warning'];
  for (const i of inputs) args.push(...i);
  args.push(
    '-filter_complex', filterComplex,
    '-map', '[vout]',
    '-map', '[aout]',
    '-c:v', 'libx264',
    '-preset', settings.preset,
    '-pix_fmt', 'yuv420p',
    '-r', String(fps)
  );
  if (settings.videoBitrateKbps) {
    const b = settings.videoBitrateKbps;
    args.push('-b:v', `${b}k`, '-maxrate', `${Math.round(b * 1.5)}k`, '-bufsize', `${b * 2}k`);
  } else {
    args.push('-crf', String(settings.crf));
  }
  args.push(
    '-c:a', 'aac',
    '-b:a', `${settings.audioBitrateKbps}k`,
    '-ar', String(AUDIO_RATE),
    '-movflags', '+faststart',
    '-t', num(D),
    '-progress', 'pipe:1',
    '-nostats',
    input.outputPath
  );

  return { args, filterComplex, textFiles, warnings, durationSec: D, totalFrames: Math.ceil(D * fps) };
}
