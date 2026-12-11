import { describe, expect, it } from 'vitest';
import { TimelineSchema } from '@ai-video-studio/video-schema';
import {
  RenderBuildError,
  ResolvedMedia,
  atempoChain,
  buildRenderCommand,
  effectFilter,
  parseColor,
  quoteFilterValue,
} from '../src/filter-graph';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const VIDEO: ResolvedMedia = { path: '/s/a.mp4', kind: 'video', hasVideo: true, hasAudio: true };
const SILENT: ResolvedMedia = { path: '/s/b.mp4', kind: 'video', hasVideo: true, hasAudio: false };
const IMAGE: ResolvedMedia = { path: '/s/c.png', kind: 'image', hasVideo: true, hasAudio: false };
const AUDIO: ResolvedMedia = { path: '/s/d.mp3', kind: 'audio', hasVideo: false, hasAudio: true };
const MEDIA = { [u(901)]: VIDEO, [u(902)]: SILENT, [u(903)]: IMAGE, [u(904)]: AUDIO };

const settings = { width: 1280, height: 720, fps: 25, crf: 23, preset: 'fast', audioBitrateKbps: 192 };

function timeline(tracks: unknown[], extra: Record<string, unknown> = {}) {
  return TimelineSchema.parse({ id: u(1), width: 1280, height: 720, fps: 25, tracks, ...extra });
}
const track = (n: number, index: number, type: string, clips: unknown[], extra = {}) => ({
  id: u(n), type, index, clips, ...extra,
});
const clip = (n: number, trackN: number, type: string, extra: Record<string, unknown> = {}) => ({
  id: u(n), trackId: u(trackN), type, name: `c${n}`, start: 0, duration: 4, ...extra,
});

function build(tl: ReturnType<typeof timeline>, over: Partial<Parameters<typeof buildRenderCommand>[0]> = {}) {
  return buildRenderCommand({
    timeline: tl, settings, media: MEDIA, fontPath: '/f/font.ttf', textDir: '/tmp/t', outputPath: '/tmp/out.mp4', ...over,
  });
}

describe('atempoChain', () => {
  it('is empty for normal speed', () => expect(atempoChain(1)).toEqual([]));
  it('uses a single filter inside 0.5..2', () => {
    expect(atempoChain(1.5)).toEqual(['atempo=1.5']);
    expect(atempoChain(0.5)).toEqual(['atempo=0.5']);
    expect(atempoChain(2)).toEqual(['atempo=2']);
  });
  it('chains for speeds above 2', () => {
    expect(atempoChain(4)).toEqual(['atempo=2', 'atempo=2']);
    expect(atempoChain(10)).toEqual(['atempo=2', 'atempo=2', 'atempo=2', 'atempo=1.25']);
  });
  it('chains for speeds below 0.5', () => {
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5']);
    expect(atempoChain(0.1)).toEqual(['atempo=0.5', 'atempo=0.5', 'atempo=0.5', 'atempo=0.8']);
  });
  it('rejects invalid speeds', () => expect(() => atempoChain(0)).toThrow(RenderBuildError));
  it('the chain multiplies back to the requested speed', () => {
    for (const s of [0.1, 0.3, 0.75, 1.25, 3, 7.5, 10]) {
      const product = atempoChain(s).reduce((p, f) => p * parseFloat(f.split('=')[1]), 1);
      expect(product).toBeCloseTo(s, 3);
    }
  });
});

describe('parseColor / escaping helpers', () => {
  it('parses hex, rgba and named colours', () => {
    expect(parseColor('#fff')).toEqual({ rgb: '0xFFFFFF', alpha: 1 });
    expect(parseColor('#ff8800')).toEqual({ rgb: '0xFF8800', alpha: 1 });
    expect(parseColor('#ff880080')?.alpha).toBeCloseTo(0.502, 2);
    expect(parseColor('rgba(0, 0, 0, 0.6)')).toEqual({ rgb: '0x000000', alpha: 0.6 });
    expect(parseColor('white')).toEqual({ rgb: 'white', alpha: 1 });
  });
  it('rejects anything that could inject filter syntax', () => {
    expect(parseColor("red:text='x'")).toBeNull();
    expect(parseColor('url(javascript)')).toBeNull();
    expect(parseColor(undefined)).toBeNull();
  });
  it('quotes values and refuses quote/backslash/newline characters', () => {
    expect(quoteFilterValue('between(t,1,2)')).toBe("'between(t,1,2)'");
    expect(() => quoteFilterValue("a'b")).toThrow(RenderBuildError);
    expect(() => quoteFilterValue('a\\b')).toThrow(RenderBuildError);
  });
  it('maps effects and reports unknown ones as unsupported', () => {
    expect(effectFilter('blur', 4)).toBe('gblur=sigma=4');
    expect(effectFilter('grayscale', 1)).toBe('hue=s=0');
    expect(effectFilter('nope', 1)).toBeNull();
  });
});

describe('buildRenderCommand', () => {
  it('rejects an empty timeline', () => {
    expect(() => build(timeline([track(10, 0, 'video', [])]))).toThrow(/nothing to render/);
  });

  it('produces H.264/AAC faststart MP4 args with progress and a fixed duration', () => {
    const r = build(timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })])]));
    expect(r.durationSec).toBe(4);
    expect(r.totalFrames).toBe(100);
    const a = r.args;
    expect(a).toContain('libx264');
    expect(a).toContain('aac');
    expect(a[a.indexOf('-movflags') + 1]).toBe('+faststart');
    expect(a[a.indexOf('-crf') + 1]).toBe('23');
    expect(a[a.indexOf('-t', a.indexOf('-movflags')) + 1]).toBe('4');
    expect(a.slice(-4)).toEqual(['-progress', 'pipe:1', '-nostats', '/tmp/out.mp4']);
    expect(a).toContain('[vout]');
    expect(a).toContain('[aout]');
  });

  it('trims the source with -ss/-t and scales -t by speed', () => {
    const r = build(
      timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901), sourceStart: 2.5, duration: 4, audio: { speed: 2 } })])])
    );
    const i = r.args.indexOf('-i');
    expect(r.args.slice(i - 4, i + 2)).toEqual(['-ss', '2.5', '-t', '8', '-i', '/s/a.mp4']);
    expect(r.filterComplex).toContain('setpts=PTS/2');
    expect(r.filterComplex).toContain('atempo=2');
  });

  it('chains atempo for extreme speeds', () => {
    const r = build(
      timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901), audio: { speed: 4 } })])])
    );
    expect(r.filterComplex).toContain('atempo=2,atempo=2');
  });

  it('freezes the last frame / pads audio when the source is shorter than the slot', () => {
    const r = build(timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })])]));
    expect(r.filterComplex).toContain('tpad=stop_mode=clone:stop_duration=4');
    expect(r.filterComplex).toContain('trim=duration=4');
    expect(r.filterComplex).toContain('apad=whole_dur=4');
  });

  it('does not mix audio from clips without an audio stream', () => {
    const r = build(timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(902) })])]));
    expect(r.filterComplex).not.toMatch(/\[0:a\]/);
    expect(r.filterComplex).toContain('[abase]anull[aout]');
  });

  it('honours track mute, clip mute and track visibility', () => {
    const muted = build(
      timeline([
        track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })], { isMuted: true }),
        track(11, 1, 'video', [clip(101, 11, 'video', { mediaId: u(901), audio: { muted: true } })]),
      ])
    );
    expect(muted.filterComplex).toContain('[abase]anull[aout]');
    const hidden = build(
      timeline([
        track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })]),
        track(11, 1, 'video', [clip(101, 11, 'video', { mediaId: u(901), start: 10 })], { isVisible: false }),
      ])
    );
    expect(hidden.durationSec).toBe(4); // the hidden clip does not extend the output
    expect(hidden.args.filter((a) => a === '-i')).toHaveLength(1);
  });

  it('mixes audio clips with adelay, volume, fades and pan', () => {
    const r = build(
      timeline([
        track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })]),
        track(11, 1, 'audio', [
          clip(110, 11, 'audio', {
            mediaId: u(904), start: 1.5, duration: 6, sourceStart: 3,
            audio: { volume: 0.5, fadeInDuration: 1, fadeOutDuration: 2, pan: -0.5 },
          }),
        ]),
      ])
    );
    expect(r.durationSec).toBe(7.5);
    expect(r.filterComplex).toContain('adelay=1500|1500');
    expect(r.filterComplex).toContain('volume=0.5');
    expect(r.filterComplex).toContain('afade=t=in:st=0:d=1');
    expect(r.filterComplex).toContain('afade=t=out:st=4:d=2');
    expect(r.filterComplex).toContain('pan=stereo|c0=1*c0|c1=0.5*c1');
    expect(r.filterComplex).toContain('amix=inputs=3');
  });

  it('orders overlays by zIndex, then track index, then start', () => {
    const r = build(
      timeline([
        track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })]), // input 0
        track(11, 2, 'video', [clip(101, 11, 'image', { mediaId: u(903) })]), // input 1 (higher track)
        track(12, 1, 'video', [clip(102, 12, 'video', { mediaId: u(902), transform: { zIndex: 5 } })]), // input 2 (zIndex 5 => top)
        track(13, 3, 'video', [clip(103, 13, 'video', { mediaId: u(902), transform: { zIndex: -1 } })]), // input 3 (bottom)
      ])
    );
    // inputs are created in paint order (bottom first): z-1 clip, track0, track2 image, z5 clip
    const sources = r.args.filter((_, i) => r.args[i - 1] === '-i');
    expect(sources).toEqual(['/s/b.mp4', '/s/a.mp4', '/s/c.png', '/s/b.mp4']);
    // each overlay consumes the previous stage, so later inputs paint on top
    expect(r.filterComplex).toContain('[base][v0]overlay');
    expect(r.filterComplex).toContain('[s1][v1]overlay');
    expect(r.filterComplex).toContain('[s2][v2]overlay');
    expect(r.filterComplex).toContain('[s3][v3]overlay');
    expect(r.filterComplex).toContain('[s4]format=yuv420p[vout]');
  });

  it('applies transform: position, scale, rotation, opacity and enable window', () => {
    const r = build(
      timeline([
        track(10, 0, 'video', [
          clip(100, 10, 'video', {
            mediaId: u(901), start: 2, duration: 3,
            transform: { x: 100, y: -50, scale: 0.5, rotation: 90, opacity: 0.5 },
          }),
        ]),
      ])
    );
    expect(r.filterComplex).toContain('scale=w=640:h=360:force_original_aspect_ratio=decrease');
    expect(r.filterComplex).toContain('format=rgba');
    expect(r.filterComplex).toContain('rotate=a=1.5708');
    expect(r.filterComplex).toContain('colorchannelmixer=aa=0.5');
    expect(r.filterComplex).toContain("x='(main_w-overlay_w)/2+100'");
    expect(r.filterComplex).toContain("y='(main_h-overlay_h)/2+-50'");
    expect(r.filterComplex).toContain("enable='between(t,2,5)'");
    expect(r.filterComplex).toContain('setpts=PTS-STARTPTS+2/TB');
  });

  it('scales pixel offsets when the output resolution differs from the timeline', () => {
    const r = build(
      timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901), transform: { x: 100 } })])]),
      { settings: { ...settings, width: 640, height: 360 } }
    );
    expect(r.filterComplex).toContain('+50');
    expect(r.filterComplex).toContain('s=640x360');
  });

  it('turns fade / crossfade / dissolve transitions into alpha fades and reports the rest', () => {
    const r = build(
      timeline([
        track(10, 0, 'video', [
          clip(100, 10, 'video', {
            mediaId: u(901),
            transitionIn: { id: u(500), type: 'fade', duration: 1 },
            transitionOut: { id: u(501), type: 'wipe_left', duration: 1 },
          }),
          clip(101, 10, 'video', { mediaId: u(902), start: 4, transitionIn: { id: u(502), type: 'crossfade', duration: 0.5 } }),
        ]),
      ])
    );
    expect(r.filterComplex).toContain('fade=t=in:st=0:d=1:alpha=1');
    expect(r.filterComplex).toContain('fade=t=in:st=0:d=0.5:alpha=1');
    expect(r.warnings.some((w) => w.includes('wipe_left'))).toBe(true);
  });

  it('applies supported effects and warns about nothing for them', () => {
    const r = build(
      timeline([
        track(10, 0, 'video', [
          clip(100, 10, 'video', {
            mediaId: u(901),
            effects: [
              { id: u(600), type: 'blur', value: 3 },
              { id: u(601), type: 'grayscale', value: 1 },
              { id: u(602), type: 'saturation', value: 1.5, enabled: false },
            ],
          }),
        ]),
      ])
    );
    expect(r.filterComplex).toContain('gblur=sigma=3');
    expect(r.filterComplex).toContain('hue=s=0');
    expect(r.filterComplex).not.toContain('saturation');
    expect(r.warnings).toEqual([]);
  });

  it('covers the canvas with images', () => {
    const r = build(timeline([track(10, 0, 'video', [clip(100, 10, 'image', { mediaId: u(903) })])]));
    expect(r.args).toContain('-loop');
    expect(r.filterComplex).toContain('force_original_aspect_ratio=increase');
    expect(r.filterComplex).toContain('crop=w=1280:h=720');
    expect(r.filterComplex).toContain('[abase]anull[aout]');
  });

  it('fails clearly on missing media / wrong media kind', () => {
    expect(() => build(timeline([track(10, 0, 'video', [clip(100, 10, 'video')])]))).toThrow(/no mediaId/);
    expect(() => build(timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(777) })])]))).toThrow(/not resolved/);
    expect(() => build(timeline([track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(903) })])]))).toThrow(/media is image/);
  });

  describe('text', () => {
    const textClip = (content: string, extra: Record<string, unknown> = {}) =>
      clip(120, 12, 'text', { start: 1, duration: 3, text: { content, ...extra } });

    it('writes content to a text file (never into the filter string) so no escaping can break it', () => {
      const nasty = "It's 100%: [done]; \\o/ , \"quoted\"";
      const r = build(timeline([track(12, 0, 'text', [textClip(nasty)])]));
      expect(r.textFiles).toEqual([{ path: '/tmp/t/text_0.txt', content: nasty }]);
      expect(r.filterComplex).not.toContain('done');
      expect(r.filterComplex).toContain("textfile='/tmp/t/text_0.txt'");
      expect(r.filterComplex).toContain('expansion=none');
      expect(r.filterComplex).toContain("fontfile='/f/font.ttf'");
      expect(r.filterComplex).toContain("enable='between(t,1,4)'");
    });

    it('draws one drawtext per line, vertically distributed', () => {
      const r = build(timeline([track(12, 0, 'text', [textClip('one\ntwo', { fontSize: 90, lineHeight: 1.2 })])]));
      expect(r.textFiles.map((f) => f.content)).toEqual(['one', 'two']);
      expect(r.filterComplex).toContain("y='324-line_h/2'");
      expect(r.filterComplex).toContain("y='396-line_h/2'");
    });

    it('supports colour, background box, stroke, alignment and opacity', () => {
      const r = build(
        timeline([
          track(12, 0, 'text', [
            clip(120, 12, 'text', {
              duration: 3,
              transform: { opacity: 0.5 },
              text: {
                content: 'Hi', color: '#FF0000', backgroundColor: 'rgba(0,0,0,0.5)', textAlign: 'right',
                strokeWidth: 2, strokeColor: '#00ff00', padding: 10, fontSize: 108,
              },
            }),
          ]),
        ])
      );
      const f = r.filterComplex;
      expect(f).toContain('fontcolor=0xFF0000');
      expect(f).toContain('box=1:boxcolor=0x000000@0.5:boxborderw=');
      expect(f).toContain('borderw=');
      expect(f).toContain('bordercolor=0x00FF00');
      expect(f).toContain("x='1216-text_w'");
      expect(f).toContain("alpha='0.5'");
      expect(f).toContain('fontsize=72'); // 108 * 720/1080
    });

    it('fails clearly if there is text but no font', () => {
      expect(() => build(timeline([track(12, 0, 'text', [textClip('x')])]), { fontPath: undefined })).toThrow(/FONT_PATH/);
    });

    it('rejects a font path that could break out of the quoting', () => {
      expect(() => build(timeline([track(12, 0, 'text', [textClip('x')])]), { fontPath: "/f/it's.ttf" })).toThrow(RenderBuildError);
    });

    it('paints text above video at equal z-index because the text track index is higher', () => {
      const r = build(
        timeline([
          track(12, 2, 'text', [textClip('top')]),
          track(10, 0, 'video', [clip(100, 10, 'video', { mediaId: u(901) })]),
        ])
      );
      expect(r.filterComplex.indexOf('overlay=')).toBeLessThan(r.filterComplex.indexOf('drawtext='));
    });

    it('reports unsupported text features instead of ignoring them silently', () => {
      const r = build(
        timeline([track(12, 0, 'text', [textClip('x', { letterSpacing: 3, shadowBlur: 5, fontStyle: 'italic' })])])
      );
      expect(r.warnings.join('\n')).toMatch(/Letter spacing/);
      expect(r.warnings.join('\n')).toMatch(/shadow blur/);
      expect(r.warnings.join('\n')).toMatch(/Italic/);
    });
  });
});
