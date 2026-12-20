import { ALL_FORMATS, AudioSampleSink, BlobSource, CanvasSink, Input } from 'mediabunny';
import init, {
  AudioEncoder as GbaAudioEncoder,
  CartBuilder,
  Splitter,
  Subtitles,
  audio_too_big_message,
  candidates,
  encode_gop_packed,
  fit_layout,
  max_rom_size,
  too_big_message,
} from '../wasm-pkg/vid2gba.js';

type Request = {
  file: File;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  title: string;
  fps: number;
  quality: string;
  monochrome: boolean;
  realGba: boolean;
};

type WorkerMessage =
  | { type: 'progress'; fraction: number; label: string }
  | { type: 'error'; message: string }
  | { type: 'done'; rom: Uint8Array; summary: string };

const AUDIO_RATE = 13379;

function send(message: WorkerMessage, transfer: Transferable[] = []) {
  self.postMessage(message, transfer);
}

async function makeAudio(input: Input, request: Request) {
  const track = request.hasAudio ? await input.getPrimaryAudioTrack() : null;
  if (!track) {
    const encoder = new GbaAudioEncoder(AUDIO_RATE);
    encoder.push_silence(Math.max(1, Math.round(request.duration * AUDIO_RATE)));
    return { data: encoder.finish(), samples: encoder.samples() };
  }

  let encoder: GbaAudioEncoder | null = null;
  let written = 0;

  for await (const sample of new AudioSampleSink(track).samples(0, request.duration)) {
    try {
      const rate = sample.sampleRate;
      encoder ??= new GbaAudioEncoder(rate);

      const from = Math.max(0, Math.round((0 - sample.timestamp) * rate));
      const to = Math.min(
        sample.numberOfFrames,
        Math.round((request.duration - sample.timestamp) * rate),
      );
      if (to <= from) continue;

      const outputStart = Math.max(0, Math.round(sample.timestamp * rate) + from);
      if (outputStart > written) {
        encoder.push(new Float32Array(outputStart - written));
      }

      const mono = new Float32Array(to - from);
      const plane = new Float32Array(sample.numberOfFrames);
      for (let channel = 0; channel < sample.numberOfChannels; channel++) {
        sample.copyTo(plane, { format: 'f32-planar', planeIndex: channel });
        for (let i = from; i < to; i++) {
          mono[i - from] += plane[i] / sample.numberOfChannels;
        }
      }
      encoder.push(mono);
      written = Math.max(written, outputStart + mono.length);
    } finally {
      sample.close();
    }
  }

  const targetSamples = Math.round(request.duration * (encoder ? AUDIO_RATE : AUDIO_RATE));
  if (!encoder) encoder = new GbaAudioEncoder(AUDIO_RATE);
  if (written === 0) {
    encoder.push_silence(Math.max(1, targetSamples));
  } else {
    // Fill a short audio track to the end of the video with silence.
    const estimatedWritten = Math.round(written * AUDIO_RATE / (track ? (await input.getPrimaryAudioTrack())!.getSampleRate() : AUDIO_RATE));
    if (estimatedWritten < targetSamples) encoder.push_silence(targetSamples - estimatedWritten);
  }

  const data = encoder.finish();
  return { data, samples: encoder.samples() };
}

function downscale(
  source: OffscreenCanvas,
  context: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  scratch: OffscreenCanvas[],
) {
  let current: OffscreenCanvas = source;
  for (let index = 0; current.width > width * 2 && current.height > height * 2; index++) {
    const nextWidth = Math.max(width, Math.ceil(current.width / 2));
    const nextHeight = Math.max(height, Math.ceil(current.height / 2));
    const stage = scratch[index] ?? (scratch[index] = new OffscreenCanvas(nextWidth, nextHeight));
    if (stage.width !== nextWidth || stage.height !== nextHeight) {
      stage.width = nextWidth;
      stage.height = nextHeight;
    }
    const stageContext = stage.getContext('2d');
    if (!stageContext) throw new Error('No se pudo crear el lienzo auxiliar.');
    stageContext.imageSmoothingEnabled = true;
    stageContext.imageSmoothingQuality = 'high';
    stageContext.drawImage(current, 0, 0, nextWidth, nextHeight);
    current = stage;
  }
  context.drawImage(current, 0, 0, width, height);
}

async function encodeFrames(
  input: Input,
  request: Request,
  step: { fps: number; codebook: number; skip: number },
  layout: { w: number; h: number; half_res: boolean },
  cart: CartBuilder,
  candidateIndex: number,
  candidateCount: number,
): Promise<boolean> {
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('No se encontró una pista de vídeo.');
  const sink = new CanvasSink(track, { poolSize: 2 });
  const canvas = new OffscreenCanvas(layout.w, layout.h);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('El navegador no permite crear un lienzo Offscreen.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';

  const splitter = new Splitter(step.fps, layout.w, layout.h, request.realGba);
  const scratch: OffscreenCanvas[] = [];
  let count = 0;
  let leadingFrames = 0;
  let lastFrame: Uint8Array | null = null;
  let overflow = false;
  const expected = Math.max(1, Math.ceil(request.duration * step.fps));

  const pushRgba = (rgba: Uint8Array) => {
    const group = splitter.push(rgba);
    count++;
    if (group) {
      const packed = encode_gop_packed(group, layout.w, layout.h, step.codebook, step.skip);
      if (!cart.accept(packed)) overflow = true;
    }
    const fraction = Math.min(1, count / expected);
    send({
      type: 'progress',
      fraction: (candidateIndex + fraction) / candidateCount,
      label: `Intento ${candidateIndex + 1}/${candidateCount} · ${step.fps} FPS · ${Math.round(fraction * 100)}%`,
    });
  };

  function* timestamps() {
    for (let frame = 0; ; frame++) {
      const time = frame / step.fps;
      if (time >= request.duration) return;
      yield time;
    }
  }

  for await (const wrapped of sink.canvasesAtTimestamps(timestamps())) {
    if (overflow) break;
    if (!wrapped) {
      if (lastFrame) pushRgba(lastFrame);
      else leadingFrames++;
      continue;
    }

    downscale(wrapped.canvas, context, layout.w, layout.h, scratch);
    const image = context.getImageData(0, 0, layout.w, layout.h);
    const pixels = image.data;
    if (request.monochrome) {
      for (let i = 0; i < pixels.length; i += 4) {
        const gray = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
        pixels[i] = gray;
        pixels[i + 1] = gray;
        pixels[i + 2] = gray;
      }
    }
    lastFrame = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    while (leadingFrames > 0 && !overflow) {
      pushRgba(lastFrame);
      leadingFrames--;
    }
    if (!overflow) pushRgba(lastFrame);
  }

  if (!overflow) {
    const finalGroup = splitter.finish();
    if (finalGroup) {
      const packed = encode_gop_packed(finalGroup, layout.w, layout.h, step.codebook, step.skip);
      if (!cart.accept(packed)) overflow = true;
    }
  }

  splitter.free();
  if (overflow) return false;
  if (count === 0) throw new Error('No se pudieron decodificar fotogramas del vídeo.');
  cart.end_video(layout, step.fps);
  return true;
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  let input: Input | null = null;
  try {
    send({ type: 'progress', fraction: 0.01, label: 'Cargando el motor de vídeo…' });
    await init();
    input = new Input({ source: new BlobSource(request.file), formats: ALL_FORMATS });

    send({ type: 'progress', fraction: 0.03, label: 'Preparando audio…' });
    const audio = await makeAudio(input, request);
    const subtitles = Subtitles.empty();
    const cart = new CartBuilder();
    cart.add_video(request.width, request.height, audio.data, audio.samples, subtitles);
    subtitles.free();

    const max = max_rom_size();
    const fixed = cart.fixed_size(request.title);
    if (fixed >= max) {
      send({
        type: 'error',
        message: audio_too_big_message(request.duration, max, fixed, audio.data.length, false),
      });
      return;
    }

    const useHalfRes = request.quality === 'low';
    const steps = candidates(request.fps || undefined, useHalfRes);
    let bestSeconds = 0;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      cart.begin_step(max - fixed);
      const layout = fit_layout(request.width, request.height, step.half_res);
      const fits = await encodeFrames(input, request, step, layout, cart, i, steps.length);
      if (fits) {
        const rom = cart.build(request.title);
        const size = (rom.length / 1048576).toFixed(2);
        const summary = `${size} MiB · ${layout.w} × ${layout.h} · ${step.fps} FPS`;
        send({ type: 'done', rom, summary }, [rom.buffer]);
        return;
      }
      bestSeconds = Math.max(bestSeconds, cart.frames_fit() / step.fps);
    }

    send({
      type: 'error',
      message: too_big_message(request.duration, max, bestSeconds),
    });
  } catch (error) {
    send({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    input?.dispose();
  }
};
