export const CLIP_RATE = 22050;
export const MAX_CLIP_SECONDS = 3;
export const MAX_CLIP_SOURCE_BYTES = 15 * 1024 * 1024;

export function trimLeadingSilence(samples: Float32Array, threshold = 0.02): Float32Array {
  let i = 0;
  while (i < samples.length && Math.abs(samples[i]) < threshold) i++;
  return samples.slice(i);
}

/** PCM mono 16-bit WAV. Refuses more than MAX_CLIP_SECONDS so callers cut first. */
export function encodeWavMono16(samples: Float32Array, sampleRate: number): Uint8Array {
  if (samples.length > MAX_CLIP_SECONDS * sampleRate) throw new Error('Clip is too long.');
  const dataLen = samples.length * 2;
  const out = new Uint8Array(44 + dataLen);
  const v = new DataView(out.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, k) => (out[o + k] = c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, dataLen, true);
  samples.forEach((s, k) => {
    const c = Math.max(-1, Math.min(1, s));
    v.setInt16(44 + k * 2, c < 0 ? Math.round(c * 32768) : Math.round(c * 32767), true);
  });
  return out;
}

/** Browser-only: decode (resampled to CLIP_RATE), mono, trim, cut to 3 s, WAV. */
export async function prepareClip(file: Blob): Promise<Blob> {
  if (file.size > MAX_CLIP_SOURCE_BYTES) throw new Error('That file is too big.');
  let audio: AudioBuffer;
  try {
    const buf = await file.arrayBuffer();
    audio = await new OfflineAudioContext(1, 1, CLIP_RATE).decodeAudioData(buf);
  } catch {
    throw new Error('Not a sound file.');
  }
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += ch[i] / audio.numberOfChannels;
  }
  const trimmed = trimLeadingSilence(mono).subarray(0, CLIP_RATE * MAX_CLIP_SECONDS);
  if (trimmed.length === 0) throw new Error('That clip is silent.');
  return new Blob([encodeWavMono16(trimmed, CLIP_RATE) as BlobPart], { type: 'audio/wav' });
}

export function canRecord(): boolean {
  return (
    typeof isSecureContext !== 'undefined' &&
    isSecureContext &&
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Browser-only: records up to 3 s (or until abort); resolves with the raw recording. */
export async function recordClip(signal?: AbortSignal): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stream.getTracks().forEach((t) => t.stop());
  };
  if (signal?.aborted) {
    release();
    return new Blob([]);
  }
  return new Promise<Blob>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      release();
    };
    try {
      const rec = new MediaRecorder(stream);
      const parts: Blob[] = [];
      const stop = () => {
        if (rec.state !== 'inactive') rec.stop();
      };
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        done();
        signal?.removeEventListener('abort', stop);
        resolve(new Blob(parts, { type: rec.mimeType }));
      };
      rec.onerror = () => {
        done();
        signal?.removeEventListener('abort', stop);
        reject(new Error('Recording failed.'));
      };
      signal?.addEventListener('abort', stop);
      rec.start();
      timer = setTimeout(stop, MAX_CLIP_SECONDS * 1000);
    } catch {
      done();
      reject(new Error('Recording failed.'));
    }
  });
}
