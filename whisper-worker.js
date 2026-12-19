// Transkripsi di perangkat dengan Whisper (Transformers.js). Berjalan di Web Worker agar halaman tidak macet.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2';

env.allowLocalModels = false;

let asr = null;
let loadedKey = '';

async function load(model, device) {
  const key = model + '|' + device;
  if (asr && loadedKey === key) return device;
  const progress_callback = p => {
    if (p.status === 'progress') self.postMessage({ type: 'dl', file: p.file, loaded: p.loaded, total: p.total });
  };
  try {
    asr = await pipeline('automatic-speech-recognition', model, {
      device,
      dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback
    });
    loadedKey = key;
    return device;
  } catch (e) {
    if (device !== 'wasm') return load(model, 'wasm');
    throw e;
  }
}

self.onmessage = async ({ data }) => {
  try {
    const used = await load(data.model, data.device);
    self.postMessage({ type: 'ready', device: used });
    const out = await asr(data.audio, {
      language: 'indonesian',
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true
    });
    const chunks = (out && out.chunks && out.chunks.length)
      ? out.chunks.map(c => ({ start: c.timestamp[0] || 0, end: c.timestamp[1], text: c.text }))
      : [{ start: 0, end: null, text: (out && out.text) || '' }];
    self.postMessage({ type: 'done', id: data.id, chunks });
  } catch (e) {
    self.postMessage({ type: 'error', id: data.id, message: String((e && e.message) || e) });
  }
};
