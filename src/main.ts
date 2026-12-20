import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';

type MediaInfo = {
  duration: number;
  width: number;
  height: number;
  audio: boolean;
};

type WorkerMessage =
  | { type: 'progress'; fraction: number; label: string }
  | { type: 'error'; message: string }
  | { type: 'done'; rom: Uint8Array; summary: string };

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Falta el elemento #${id}`);
  return el as T;
};

const splash = $('splash');
const app = $('app');
const input = $('videoFile') as HTMLInputElement;
const dropzone = $('dropzone');
const video = $('video') as HTMLVideoElement;
const card = $('previewCard');
const canvas = $('gbaCanvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const convertButton = $('convertButton') as HTMLButtonElement;
const progressPanel = $('progressPanel');
const progressBar = $('progressBar') as HTMLProgressElement;
const progressLabel = $('progressLabel');
const progressPercent = $('progressPercent');
const errorPanel = $('errorPanel');
const downloadPanel = $('downloadPanel');
const downloadInfo = $('downloadInfo');
const downloadButton = $('downloadButton') as HTMLButtonElement;
const qualitySelect = $('quality') as HTMLSelectElement;
const qualityHint = $('qualityHint');

let selectedFile: File | null = null;
let mediaInfo: MediaInfo | null = null;
let objectUrl: string | null = null;
let downloadUrl: string | null = null;
let worker: Worker | null = null;
let previewFrame = 0;

window.setTimeout(() => {
  splash.classList.add('hide');
  app.hidden = false;
}, 950);

function updateQualityHint() {
  const hints: Record<string, string> = {
    low: 'Prioriza que el ROM ocupe menos espacio; reduce la resolución interna.',
    balanced: 'Busca el mejor equilibrio y puede reducir calidad si el vídeo no cabe.',
    high: 'Mantiene resolución completa y usa ajustes de compresión más detallados; puede necesitar más espacio.',
  };
  qualityHint.textContent = hints[qualitySelect.value] ?? hints.balanced;
}

function drawPreview() {
  if (!ctx || video.readyState < 2) return;
  const w = canvas.width;
  const h = canvas.height;
  const vw = video.videoWidth || w;
  const vh = video.videoHeight || h;
  const scale = Math.max(w / vw, h / vh);
  const sw = w / scale;
  const sh = h / scale;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
  if (($('palette') as HTMLSelectElement).value === 'mono') {
    const frame = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < frame.data.length; i += 4) {
      const y = 0.299 * frame.data[i] + 0.587 * frame.data[i + 1] + 0.114 * frame.data[i + 2];
      frame.data[i] = y;
      frame.data[i + 1] = y;
      frame.data[i + 2] = y;
    }
    ctx.putImageData(frame, 0, 0);
  }
}

function previewTick() {
  drawPreview();
  if (!video.paused && !video.ended) previewFrame = requestAnimationFrame(previewTick);
}

function revokeDownload() {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
}

function resetOutput() {
  downloadPanel.hidden = true;
  errorPanel.hidden = true;
  revokeDownload();
}

function stopWorker() {
  worker?.terminate();
  worker = null;
  progressPanel.hidden = true;
  convertButton.disabled = !selectedFile || !mediaInfo;
}

async function inspectFile(file: File): Promise<MediaInfo> {
  const source = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await source.getPrimaryVideoTrack();
    if (!track) throw new Error('El archivo no contiene una pista de vídeo reconocible.');
    const duration = await source.computeDuration();
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('No se pudo leer la duración del vídeo.');
    if (!(await track.canDecode())) {
      const codec = (await track.getCodec()) ?? 'este códec';
      throw new Error(`El navegador no puede decodificar ${codec}. Prueba a guardar el vídeo como MP4 con H.264.`);
    }
    const audioTrack = await source.getPrimaryAudioTrack();
    const audio = audioTrack ? await audioTrack.canDecode() : false;
    return {
      duration,
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
      audio,
    };
  } finally {
    source.dispose();
  }
}

async function loadFile(file: File) {
  if (!file || (!file.type.startsWith('video/') && !/\.(avi|mp4|mov|mkv|webm|mpg|mpeg)$/i.test(file.name))) {
    errorPanel.textContent = 'Selecciona un archivo de vídeo compatible.';
    errorPanel.hidden = false;
    return;
  }

  stopWorker();
  resetOutput();
  selectedFile = file;
  mediaInfo = null;
  convertButton.disabled = true;
  card.hidden = false;
  $('fileName').textContent = file.name;
  $('fileSize').textContent = (file.size / 1048576).toFixed(2) + ' MiB';
  $('previewStatus').textContent = 'Analizando el formato y los códecs…';

  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(file);
  video.src = objectUrl;
  video.load();

  try {
    mediaInfo = await inspectFile(file);
    const seconds = Math.round(mediaInfo.duration);
    $('previewStatus').textContent =
      `${mediaInfo.width} × ${mediaInfo.height} · ${seconds}s · ${mediaInfo.audio ? 'audio disponible' : 'sin audio compatible'}`;
    convertButton.disabled = false;
  } catch (err) {
    mediaInfo = null;
    $('previewStatus').textContent = 'No se puede convertir este archivo.';
    errorPanel.textContent = err instanceof Error ? err.message : String(err);
    errorPanel.hidden = false;
  }
}

function safeName(name: string) {
  const base = name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return (base || 'meteo-video') + '.gba';
}

function beginConversion() {
  if (!selectedFile || !mediaInfo || worker) return;
  resetOutput();
  convertButton.disabled = true;
  progressPanel.hidden = false;
  progressBar.value = 0;
  progressLabel.textContent = 'Iniciando motor GBA…';
  progressPercent.textContent = '0%';

  worker = new Worker(new URL('./converter.worker.ts', import.meta.url), { type: 'module' });
  worker.onerror = (event) => {
    stopWorker();
    errorPanel.textContent = 'Falló el motor de conversión: ' + event.message;
    errorPanel.hidden = false;
  };

  worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data;
    if (message.type === 'progress') {
      progressBar.value = Math.max(0, Math.min(1, message.fraction));
      progressLabel.textContent = message.label;
      progressPercent.textContent = Math.round(progressBar.value * 100) + '%';
      return;
    }
    if (message.type === 'error') {
      stopWorker();
      errorPanel.textContent = message.message;
      errorPanel.hidden = false;
      return;
    }

    const rom = message.rom;
    stopWorker();
    downloadUrl = URL.createObjectURL(new Blob([rom], { type: 'application/octet-stream' }));
    downloadInfo.textContent = `${message.summary} · ${safeName(selectedFile?.name ?? 'video')}`;
    downloadPanel.hidden = false;
  };

  worker.postMessage({
    file: selectedFile,
    duration: mediaInfo.duration,
    width: mediaInfo.width,
    height: mediaInfo.height,
    hasAudio: mediaInfo.audio,
    title: selectedFile.name.replace(/\.[^.]+$/, ''),
    fps: Number(($('fps') as HTMLSelectElement).value),
    quality: ($('quality') as HTMLSelectElement).value,
    monochrome: ($('palette') as HTMLSelectElement).value === 'mono',
    realGba: true,
  });
}

input.addEventListener('change', () => {
  const file = input.files?.[0];
  if (file) void loadFile(file);
});
['dragenter', 'dragover'].forEach((type) => dropzone.addEventListener(type, (event) => {
  event.preventDefault();
  dropzone.classList.add('drag');
}));
['dragleave', 'drop'].forEach((type) => dropzone.addEventListener(type, (event) => {
  event.preventDefault();
  dropzone.classList.remove('drag');
}));
dropzone.addEventListener('drop', (event) => {
  const file = (event as DragEvent).dataTransfer?.files[0];
  if (file) {
    input.value = '';
    void loadFile(file);
  }
});
video.addEventListener('loadeddata', () => {
  cancelAnimationFrame(previewFrame);
  drawPreview();
});
video.addEventListener('play', () => {
  cancelAnimationFrame(previewFrame);
  previewTick();
});
video.addEventListener('pause', () => cancelAnimationFrame(previewFrame));
video.addEventListener('seeked', drawPreview);
video.addEventListener('error', () => {
  $('previewStatus').textContent = 'Chrome no puede mostrar una vista previa nativa de este archivo; la conversión comprobará el códec por separado.';
});
$('palette').addEventListener('change', drawPreview);
qualitySelect.addEventListener('change', updateQualityHint);
updateQualityHint();
$('removeFile').addEventListener('click', () => {
  stopWorker();
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  selectedFile = null;
  mediaInfo = null;
  input.value = '';
  card.hidden = true;
  convertButton.disabled = true;
  resetOutput();
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
});
convertButton.addEventListener('click', beginConversion);
$('cancelButton').addEventListener('click', () => {
  stopWorker();
  progressPanel.hidden = true;
  errorPanel.textContent = 'Conversión cancelada.';
  errorPanel.hidden = false;
});
downloadButton.addEventListener('click', () => {
  if (!downloadUrl || !selectedFile) return;
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = safeName(selectedFile.name);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
});
window.addEventListener('beforeunload', () => {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  revokeDownload();
  worker?.terminate();
});
