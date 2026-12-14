import type { ExtractionResult, FourierStage, StudioConfig, VideoFormat } from '../types/fourier';
import { analyzeFourierAudioScore, renderAudioTrackOffline, type FourierAudioScore } from './audioSynth';
import {
  advanceCursorToTimeline,
  computeTimelineSchedule,
  drawPosterLayerTo,
  renderCompositeFrame,
  type StageLayout,
  type TimelineCursor,
} from './renderer2d';

function mp4U32(val: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, false);
  return b;
}

function mp4U16(val: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, val & 0xffff, false);
  return b;
}

function mp4Ascii(str: string): Uint8Array {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
  return b;
}

function mp4Concat(...parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (let i = 0; i < parts.length; i++) len += parts[i].length;
  const out = new Uint8Array(len);
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].length;
  }
  return out;
}

function mp4Box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const payload = mp4Concat(...parts);
  return mp4Concat(mp4U32(8 + payload.length), mp4Ascii(type), payload);
}

function mp4FullBox(type: string, ver: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
  const vf = ((ver & 0xff) << 24) | (flags & 0xffffff);
  return mp4Box(type, mp4U32(vf), ...parts);
}

function buildEsdsBox(audioSpecConfig: Uint8Array, avgBitrate = 128000, maxBitrate = 192000): Uint8Array {
  const asc = audioSpecConfig || new Uint8Array([0x11, 0x90]);
  const dsi = new Uint8Array(2 + asc.length);
  dsi[0] = 0x05;
  dsi[1] = asc.length & 0x7f;
  dsi.set(asc, 2);

  const dcPayloadLen = 13 + dsi.length;
  const dc = new Uint8Array(2 + dcPayloadLen);
  const dcView = new DataView(dc.buffer);
  dc[0] = 0x04;
  dc[1] = dcPayloadLen & 0x7f;
  dc[2] = 0x40;
  dc[3] = 0x15;
  dc[4] = 0x00;
  dc[5] = 0x18;
  dc[6] = 0x00;
  dcView.setUint32(7, maxBitrate >>> 0, false);
  dcView.setUint32(11, avgBitrate >>> 0, false);
  dc.set(dsi, 15);

  const sl = new Uint8Array([0x06, 0x01, 0x02]);
  const esPayloadLen = 3 + dc.length + sl.length;
  const es = new Uint8Array(2 + esPayloadLen);
  es[0] = 0x03;
  es[1] = esPayloadLen & 0x7f;
  es[2] = 0x00;
  es[3] = 0x02;
  es[4] = 0x00;
  es.set(dc, 5);
  es.set(sl, 5 + dc.length);
  return mp4FullBox('esds', 0, 0, es);
}

interface EncodedVideoChunkItem {
  type: 'key' | 'delta';
  ts: number;
  bytes: Uint8Array;
}

interface EncodedAudioChunkItem {
  ts: number;
  bytes: Uint8Array;
}

export function buildIsoBmffVideoFile(params: {
  width: number;
  height: number;
  fps: number;
  videoDescription: Uint8Array;
  videoChunks: EncodedVideoChunkItem[];
  audioDescription: Uint8Array | null;
  audioSampleRate: number;
  audioChannels: number;
  audioChunks: EncodedAudioChunkItem[];
  format: VideoFormat;
}): Uint8Array {
  const {
    width,
    height,
    fps,
    videoDescription,
    videoChunks,
    audioDescription,
    audioSampleRate,
    audioChannels,
    audioChunks,
    format,
  } = params;

  const isMov = format === 'mov';
  const ftyp = isMov
    ? mp4Box('ftyp', mp4Ascii('qt  '), mp4U32(0x20050300), mp4Ascii('qt  '))
    : mp4Box('ftyp', mp4Ascii('isom'), mp4U32(512), mp4Ascii('isom'), mp4Ascii('iso2'), mp4Ascii('avc1'), mp4Ascii('mp41'));

  const videoRelOffsets = new Uint32Array(videoChunks.length);
  const videoSizes = new Uint32Array(videoChunks.length);
  const videoSyncIndices: number[] = [];
  let cursor = 0;
  const mdatParts: Uint8Array[] = [];

  for (let i = 0; i < videoChunks.length; i++) {
    const ch = videoChunks[i];
    videoRelOffsets[i] = cursor;
    videoSizes[i] = ch.bytes.length;
    if (ch.type === 'key') videoSyncIndices.push(i + 1);
    mdatParts.push(ch.bytes);
    cursor += ch.bytes.length;
  }

  const hasAudio = audioChunks.length > 0 && audioDescription !== null;
  const audioRelOffsets = hasAudio ? new Uint32Array(audioChunks.length) : null;
  const audioSizes = hasAudio ? new Uint32Array(audioChunks.length) : null;
  if (hasAudio && audioRelOffsets && audioSizes) {
    for (let i = 0; i < audioChunks.length; i++) {
      const ch = audioChunks[i];
      audioRelOffsets[i] = cursor;
      audioSizes[i] = ch.bytes.length;
      mdatParts.push(ch.bytes);
      cursor += ch.bytes.length;
    }
  }

  const vidTimescale = 90000;
  const vidStep = Math.round(vidTimescale / fps);
  const vidDuration90k = videoChunks.length * vidStep;
  const audDurationSr = hasAudio ? audioChunks.length * 1024 : 0;
  const movieTimescale = 1000;
  const vidDurationMs = Math.round((vidDuration90k / vidTimescale) * movieTimescale);
  const audDurationMs = hasAudio ? Math.round((audDurationSr / audioSampleRate) * movieTimescale) : 0;
  const movieDurationMs = Math.max(vidDurationMs, audDurationMs);

  const unityMatrix = mp4Concat(
    mp4U32(0x00010000),
    mp4U32(0),
    mp4U32(0),
    mp4U32(0),
    mp4U32(0x00010000),
    mp4U32(0),
    mp4U32(0),
    mp4U32(0),
    mp4U32(0x40000000),
  );

  const buildStco = (relOffsets: Uint32Array, baseDataOffset: number) => {
    const buf = new Uint8Array(4 + relOffsets.length * 4);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, relOffsets.length, false);
    for (let i = 0; i < relOffsets.length; i++) {
      dv.setUint32(4 + i * 4, (baseDataOffset + relOffsets[i]) >>> 0, false);
    }
    return mp4FullBox('stco', 0, 0, buf);
  };

  const buildStsz = (sizes: Uint32Array) => {
    const buf = new Uint8Array(8 + sizes.length * 4);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, 0, false);
    dv.setUint32(4, sizes.length, false);
    for (let i = 0; i < sizes.length; i++) dv.setUint32(8 + i * 4, sizes[i] >>> 0, false);
    return mp4FullBox('stsz', 0, 0, buf);
  };

  const buildStscOneToOne = () => mp4FullBox('stsc', 0, 0, mp4U32(1), mp4U32(1), mp4U32(1), mp4U32(1));
  const buildDinf = () => mp4Box('dinf', mp4FullBox('dref', 0, 0, mp4U32(1), mp4FullBox('url ', 0, 1)));

  const buildMoov = (baseDataOffset: number) => {
    const mvhd = mp4FullBox(
      'mvhd',
      0,
      0,
      mp4U32(0),
      mp4U32(0),
      mp4U32(movieTimescale),
      mp4U32(movieDurationMs),
      mp4U32(0x00010000),
      mp4U16(0x0100),
      new Uint8Array(10),
      unityMatrix,
      new Uint8Array(24),
      mp4U32(hasAudio ? 3 : 2),
    );

    const vTkhd = mp4FullBox(
      'tkhd',
      0,
      3,
      mp4U32(0),
      mp4U32(0),
      mp4U32(1),
      mp4U32(0),
      mp4U32(vidDurationMs),
      new Uint8Array(8),
      mp4U16(0),
      mp4U16(0),
      mp4U16(0),
      mp4U16(0),
      unityMatrix,
      mp4U32((width << 16) >>> 0),
      mp4U32((height << 16) >>> 0),
    );
    const vMdhd = mp4FullBox(
      'mdhd',
      0,
      0,
      mp4U32(0),
      mp4U32(0),
      mp4U32(vidTimescale),
      mp4U32(vidDuration90k),
      mp4U16(0x55c4),
      mp4U16(0),
    );
    const vHdlr = mp4FullBox(
      'hdlr',
      0,
      0,
      isMov ? mp4Ascii('mhlr') : mp4U32(0),
      mp4Ascii('vide'),
      new Uint8Array(12),
      mp4Ascii('VideoHandler\0'),
    );
    const vmhd = mp4FullBox('vmhd', 0, 1, mp4U16(0), new Uint8Array(6));

    const compressor = new Uint8Array(32);
    const cname = 'Fourier Studio H264';
    compressor[0] = cname.length;
    for (let i = 0; i < cname.length; i++) compressor[i + 1] = cname.charCodeAt(i);

    const avcC = mp4Box('avcC', videoDescription);
    const pasp = mp4Box('pasp', mp4U32(1), mp4U32(1));
    const avc1 = mp4Box(
      'avc1',
      new Uint8Array(6),
      mp4U16(1),
      new Uint8Array(16),
      mp4U16(width),
      mp4U16(height),
      mp4U32(0x00480000),
      mp4U32(0x00480000),
      mp4U32(0),
      mp4U16(1),
      compressor,
      mp4U16(0x0018),
      mp4U16(0xffff),
      avcC,
      pasp,
    );
    const vStsd = mp4FullBox('stsd', 0, 0, mp4U32(1), avc1);
    const vStts = mp4FullBox('stts', 0, 0, mp4U32(1), mp4U32(videoChunks.length), mp4U32(vidStep));
    const stssData = new Uint8Array(4 + videoSyncIndices.length * 4);
    const stssView = new DataView(stssData.buffer);
    stssView.setUint32(0, videoSyncIndices.length, false);
    for (let i = 0; i < videoSyncIndices.length; i++) stssView.setUint32(4 + i * 4, videoSyncIndices[i] >>> 0, false);
    const vStss = mp4FullBox('stss', 0, 0, stssData);
    const vStbl = mp4Box(
      'stbl',
      vStsd,
      vStts,
      vStss,
      buildStscOneToOne(),
      buildStsz(videoSizes),
      buildStco(videoRelOffsets, baseDataOffset),
    );
    const vTrak = mp4Box('trak', vTkhd, mp4Box('mdia', vMdhd, vHdlr, mp4Box('minf', vmhd, buildDinf(), vStbl)));

    if (!hasAudio || !audioDescription || !audioSizes || !audioRelOffsets) {
      return mp4Box('moov', mvhd, vTrak);
    }

    const aTkhd = mp4FullBox(
      'tkhd',
      0,
      3,
      mp4U32(0),
      mp4U32(0),
      mp4U32(2),
      mp4U32(0),
      mp4U32(audDurationMs),
      new Uint8Array(8),
      mp4U16(0),
      mp4U16(0),
      mp4U16(0x0100),
      mp4U16(0),
      unityMatrix,
      mp4U32(0),
      mp4U32(0),
    );
    const aMdhd = mp4FullBox(
      'mdhd',
      0,
      0,
      mp4U32(0),
      mp4U32(0),
      mp4U32(audioSampleRate),
      mp4U32(audDurationSr),
      mp4U16(0x55c4),
      mp4U16(0),
    );
    const aHdlr = mp4FullBox(
      'hdlr',
      0,
      0,
      isMov ? mp4Ascii('mhlr') : mp4U32(0),
      mp4Ascii('soun'),
      new Uint8Array(12),
      mp4Ascii('SoundHandler\0'),
    );
    const smhd = mp4FullBox('smhd', 0, 0, mp4U16(0), mp4U16(0));

    const mp4a = mp4Box(
      'mp4a',
      new Uint8Array(6),
      mp4U16(1),
      new Uint8Array(8),
      mp4U16(audioChannels),
      mp4U16(16),
      mp4U16(0),
      mp4U16(0),
      mp4U32((audioSampleRate << 16) >>> 0),
      buildEsdsBox(audioDescription),
    );
    const aStsd = mp4FullBox('stsd', 0, 0, mp4U32(1), mp4a);
    const aStts = mp4FullBox('stts', 0, 0, mp4U32(1), mp4U32(audioChunks.length), mp4U32(1024));
    const aStbl = mp4Box(
      'stbl',
      aStsd,
      aStts,
      buildStscOneToOne(),
      buildStsz(audioSizes),
      buildStco(audioRelOffsets, baseDataOffset),
    );
    const aTrak = mp4Box('trak', aTkhd, mp4Box('mdia', aMdhd, aHdlr, mp4Box('minf', smhd, buildDinf(), aStbl)));

    return mp4Box('moov', mvhd, vTrak, aTrak);
  };

  const moovMeasure = buildMoov(0);
  const exactDataOffset = ftyp.length + moovMeasure.length + 8;
  const moovFinal = buildMoov(exactDataOffset);
  const mdatHeader = mp4Concat(mp4U32(8 + cursor), mp4Ascii('mdat'));
  return mp4Concat(ftyp, moovFinal, mdatHeader, ...mdatParts);
}

export async function findSupportedAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const profiles = [
    'avc1.64002a',
    'avc1.4d002a',
    'avc1.42002a',
    'avc1.640032',
    'avc1.4d0032',
    'avc1.640028',
    'avc1.4d0028',
    'avc1.420028',
    'avc1.42001f',
  ];
  for (const codec of profiles) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      avc: { format: 'avc' },
    };
    try {
      const sup = await VideoEncoder.isConfigSupported(cfg);
      if (sup && sup.supported) return cfg;
    } catch {
      // probar siguiente perfil
    }
  }
  return null;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function toDescriptionBytes(desc: AllowSharedBufferSource): Uint8Array {
  if (ArrayBuffer.isView(desc)) {
    return new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength));
  }
  return new Uint8Array(desc.slice(0));
}

export async function exportFourierVideoOffline(params: {
  width: number;
  height: number;
  format: VideoFormat;
  timelineStages: ReadonlyArray<FourierStage>;
  extraction: ExtractionResult | null;
  layout: StageLayout | null;
  audioScore: FourierAudioScore | null;
  config: StudioConfig;
  energyPct: number;
  shouldAbort: () => boolean;
  onStatus: (label: string) => void;
}): Promise<{ blob: Blob; filename: string; elapsedSec: number; fps: number }> {
  const {
    width,
    height,
    format,
    timelineStages,
    extraction,
    layout,
    audioScore,
    config,
    energyPct,
    shouldAbort,
    onStatus,
  } = params;

  const tStart = performance.now();
  const speed = config.speed / 10;
  const strokeW = config.strokeWidth / 10;
  const fillAlpha = config.fillAlpha / 100;
  const circleAlpha = config.circleAlpha / 100;

  const sched = computeTimelineSchedule(timelineStages, speed);
  const drawDurationSec = sched.totalDurationSec;
  const holdSec = 0.25;
  const totalDurationSec = drawDurationSec + holdSec;
  const scoreForExport = analyzeFourierAudioScore(timelineStages, width, height, speed) ?? audioScore;

  if (format === 'webm') {
    const fps = 30;
    const drawFrames = Math.max(1, Math.round(drawDurationSec * fps));
    const totalFrames = Math.max(1, Math.round(totalDurationSec * fps));

    const offCanvas = document.createElement('canvas');
    offCanvas.width = width;
    offCanvas.height = height;
    const offCtx = offCanvas.getContext('2d');
    if (!offCtx) throw new Error('Contexto offscreen 2D no disponible.');

    const offSharp = document.createElement('canvas');
    offSharp.width = width;
    offSharp.height = height;
    drawPosterLayerTo(offSharp.getContext('2d')!, width, height, 1.0, extraction, layout);

    const offLines = document.createElement('canvas');
    offLines.width = width;
    offLines.height = height;
    const offLinesCtx = offLines.getContext('2d')!;

    const offReveal = document.createElement('canvas');
    offReveal.width = width;
    offReveal.height = height;
    const offRevealCtx = offReveal.getContext('2d')!;

    const offComp = document.createElement('canvas');
    offComp.width = width;
    offComp.height = height;
    const offCompCtx = offComp.getContext('2d')!;

    const stream = offCanvas.captureStream(fps);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    const donePromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    });

    const offCursor: TimelineCursor = { stageIndex: -1, stepIndex: -1 };
    const finalArms = timelineStages.length > 0 ? timelineStages[timelineStages.length - 1].arms : [];

    recorder.start();
    for (let f = 0; f < totalFrames; f++) {
      if (shouldAbort()) {
        recorder.stop();
        await donePromise;
        throw new Error('Exportación cancelada.');
      }
      const prog = Math.min(1.0, f / Math.max(1, drawFrames - 1));
      const resolved = advanceCursorToTimeline(
        timelineStages,
        offCursor,
        prog,
        offLinesCtx,
        offRevealCtx,
        strokeW,
        config.bridgeStyle,
        config.canvasBg,
        1.0,
        width,
        height,
        speed,
      );
      renderCompositeFrame({
        targetCtx: offCtx,
        linesCanvas: offLines,
        sharpCanvas: offSharp,
        compCanvas: offComp,
        compCtx: offCompCtx,
        bufW: width,
        bufH: height,
        logicalW: width,
        logicalH: height,
        scale: 1.0,
        progress: prog,
        fillAlpha,
        circleAlpha,
        renderMode: config.renderMode,
        canvasBg: config.canvasBg,
        showGhost: config.showRefGhost,
        showFormula: config.showFormula,
        topText: config.topText,
        watermark: config.watermark,
        stageInfo: resolved,
        fallbackArms: finalArms,
        energyPct,
      });
      if (f % 4 === 0) {
        onStatus(`Grabando WEBM ${Math.min(95, Math.round((f / totalFrames) * 95))}%`);
      }
      await new Promise((r) => window.setTimeout(r, 1000 / fps));
    }
    recorder.stop();
    const blob = await donePromise;
    return {
      blob,
      filename: `fourier_studio_${Date.now()}.webm`,
      elapsedSec: (performance.now() - tStart) / 1000,
      fps,
    };
  }

  let fps = 60;
  const bitrate = Math.round(Math.max(8_500_000, width * height * 5.8));
  let avcCfg = await findSupportedAvcConfig(width, height, fps, bitrate);
  if (!avcCfg) {
    fps = 30;
    avcCfg = await findSupportedAvcConfig(width, height, fps, bitrate);
  }
  if (!avcCfg) {
    throw new Error('Tu navegador no soporta VideoEncoder H.264 hardware/software.');
  }

  const drawFrames = Math.round(drawDurationSec * fps);
  const totalFrames = Math.round(totalDurationSec * fps);
  const soundVol = config.soundEnabled ? config.soundVol / 100 : 0;

  onStatus('Generando Audio...');

  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;

  try {
    const renderedAudio = await renderAudioTrackOffline(
      scoreForExport,
      drawDurationSec,
      totalDurationSec,
      soundVol,
      config.soundPreset,
    );
    if (shouldAbort()) {
      throw new Error('Exportación cancelada.');
    }

    const videoChunks: EncodedVideoChunkItem[] = [];
    let videoDescription: Uint8Array | null = null;
    let encodeErr: Error | null = null;

    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (!videoDescription && meta?.decoderConfig?.description) {
          videoDescription = toDescriptionBytes(meta.decoderConfig.description);
        }
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        videoChunks.push({ type: chunk.type, ts: chunk.timestamp, bytes });
      },
      error: (err) => {
        encodeErr = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure(avcCfg);

    const offCanvas = document.createElement('canvas');
    offCanvas.width = width;
    offCanvas.height = height;
    const offCtx = offCanvas.getContext('2d');
    if (!offCtx) throw new Error('Contexto offscreen 2D no disponible.');

    const offSharp = document.createElement('canvas');
    offSharp.width = width;
    offSharp.height = height;
    const offSharpCtx = offSharp.getContext('2d')!;
    drawPosterLayerTo(offSharpCtx, width, height, 1.0, extraction, layout);

    const offLines = document.createElement('canvas');
    offLines.width = width;
    offLines.height = height;
    const offLinesCtx = offLines.getContext('2d')!;

    const offReveal = document.createElement('canvas');
    offReveal.width = width;
    offReveal.height = height;
    const offRevealCtx = offReveal.getContext('2d')!;

    const offComp = document.createElement('canvas');
    offComp.width = width;
    offComp.height = height;
    const offCompCtx = offComp.getContext('2d')!;

    const offCursor: TimelineCursor = { stageIndex: -1, stepIndex: -1 };
    const frameDurUs = Math.round(1_000_000 / fps);
    const finalArms = timelineStages.length > 0 ? timelineStages[timelineStages.length - 1].arms : [];

    for (let f = 0; f < totalFrames; f++) {
      if (shouldAbort() || encodeErr) break;
      const prog = Math.min(1.0, f / Math.max(1, drawFrames - 1));
      const resolved = advanceCursorToTimeline(
        timelineStages,
        offCursor,
        prog,
        offLinesCtx,
        offRevealCtx,
        strokeW,
        config.bridgeStyle,
        config.canvasBg,
        1.0,
        width,
        height,
        speed,
      );

      renderCompositeFrame({
        targetCtx: offCtx,
        linesCanvas: offLines,
        sharpCanvas: offSharp,
        compCanvas: offComp,
        compCtx: offCompCtx,
        bufW: width,
        bufH: height,
        logicalW: width,
        logicalH: height,
        scale: 1.0,
        progress: prog,
        fillAlpha,
        circleAlpha,
        renderMode: config.renderMode,
        canvasBg: config.canvasBg,
        showGhost: config.showRefGhost,
        showFormula: config.showFormula,
        topText: config.topText,
        watermark: config.watermark,
        stageInfo: resolved,
        fallbackArms: finalArms,
        energyPct,
      });

      const vf = new VideoFrame(offCanvas, {
        timestamp: Math.round((f * 1_000_000) / fps),
        duration: frameDurUs,
      });
      while (videoEncoder.encodeQueueSize > 8 && !shouldAbort() && !encodeErr) {
        await new Promise((r) => window.setTimeout(r, 1));
      }
      if (shouldAbort() || encodeErr) {
        vf.close();
        break;
      }
      videoEncoder.encode(vf, { keyFrame: f % 120 === 0 || f === drawFrames });
      vf.close();

      if (f % 8 === 0) {
        const pct = Math.min(95, Math.round((f / totalFrames) * 95));
        onStatus(`Generando ${format.toUpperCase()} ${pct}%`);
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    if (shouldAbort()) throw new Error('Exportación cancelada.');
    if (encodeErr) throw encodeErr;
    await videoEncoder.flush();
    if (encodeErr) throw encodeErr;
    if (shouldAbort()) throw new Error('Exportación cancelada.');

    if (!videoDescription) {
      throw new Error('No se recibió avcC decoderConfig description del VideoEncoder.');
    }

    const audioChunks: EncodedAudioChunkItem[] = [];
    let audioDescription: Uint8Array | null = null;
    if (renderedAudio && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
      const acCfg: AudioEncoderConfig = {
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128000,
      };
      const acSup = await AudioEncoder.isConfigSupported(acCfg).catch(() => ({ supported: false }));
      if (acSup && acSup.supported) {
        onStatus('Muxing AAC...');
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            if (!audioDescription && meta?.decoderConfig?.description) {
              audioDescription = toDescriptionBytes(meta.decoderConfig.description);
            }
            const bytes = new Uint8Array(chunk.byteLength);
            chunk.copyTo(bytes);
            audioChunks.push({ ts: chunk.timestamp, bytes });
          },
          error: (err) => {
            encodeErr = err instanceof Error ? err : new Error(String(err));
          },
        });
        audioEncoder.configure(acCfg);

        const ch0 = renderedAudio.getChannelData(0);
        const ch1 = renderedAudio.numberOfChannels > 1 ? renderedAudio.getChannelData(1) : ch0;
        const block = 4096;
        for (let off = 0; off < ch0.length; off += block) {
          if (shouldAbort() || encodeErr) break;
          const n = Math.min(block, ch0.length - off);
          const planar = new Float32Array(n * 2);
          planar.set(ch0.subarray(off, off + n), 0);
          planar.set(ch1.subarray(off, off + n), n);
          const ad = new AudioData({
            format: 'f32-planar',
            sampleRate: 48000,
            numberOfFrames: n,
            numberOfChannels: 2,
            timestamp: Math.round((off / 48000) * 1_000_000),
            data: planar,
          });
          audioEncoder.encode(ad);
          ad.close();
        }
        if (shouldAbort()) throw new Error('Exportación cancelada.');
        if (encodeErr) throw encodeErr;
        await audioEncoder.flush();
        if (encodeErr) throw encodeErr;
      }
    }

    const containerBytes = buildIsoBmffVideoFile({
      width,
      height,
      fps,
      videoDescription,
      videoChunks,
      audioDescription,
      audioSampleRate: 48000,
      audioChannels: 2,
      audioChunks,
      format,
    });

    const mimeType = format === 'mov' ? 'video/quicktime' : 'video/mp4';
    const blob = new Blob([containerBytes as Uint8Array<ArrayBuffer>], { type: mimeType });
    const filename = `fourier_studio_${Date.now()}.${format}`;
    return {
      blob,
      filename,
      elapsedSec: (performance.now() - tStart) / 1000,
      fps,
    };
  } finally {
    try {
      if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore
    }
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // ignore
    }
  }
}
