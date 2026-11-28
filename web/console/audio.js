// Console audio: microphone capture, 16 kHz WAV, Phonon playback, VIBE MODE, ggwave packet TX.
const VIRTUAL_RE = /blackhole|teams|soundflower|loopback|zoom/i;

export function resampleTo16k(input, srcRate) {
  if (srcRate === 16000) return input.slice();
  // windowed-sinc low-pass at 7.2 kHz (anti-aliasing), then fractional resampling
  const fc = 7200 / srcRate, taps = 63, half = (taps - 1) / 2, h = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const n = i - half; const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    h[i] = sinc * w; sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  const ratio = srcRate / 16000, outLen = Math.floor(input.length / ratio), out = new Float32Array(outLen);
  const filt = (idx) => { let acc = 0; for (let k = 0; k < taps; k++) { const j = idx + k - half; if (j >= 0 && j < input.length) acc += input[j] * h[k]; } return acc; };
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio, i0 = Math.floor(pos), f = pos - i0;
    out[i] = filt(i0) * (1 - f) + filt(Math.min(i0 + 1, input.length - 1)) * f;
  }
  return out;
}

export function encodeWav16(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

export class ConsoleAudio {
  constructor({ onVu, onStatus } = {}) {
    this.onVu = onVu || (() => {}); this.onStatus = onStatus || (() => {});
    this.ctx = null; this.stream = null; this.node = null; this.chunks = []; this.recording = false;
    this.deviceId = null; this.pre = []; this.preLen = 0; this.vibeOn = false; this.speaking = 0; this.packetActive = false;
  }

  async ensureCtx() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
      this.ttsGain = this.ctx.createGain(); this.ttsGain.connect(this.master);
      this.vibeGain = this.ctx.createGain(); this.vibeGain.gain.value = 0;
      const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 240; lp.Q.value = 0.5;
      this.vibeGain.connect(lp); lp.connect(this.master);
      this.packetGain = this.ctx.createGain(); this.packetGain.connect(this.ctx.destination);  // never ducked
      for (const f of [78, 117]) { const o = this.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = this.ctx.createGain(); g.gain.value = f === 78 ? 0.6 : 0.35; o.connect(g); g.connect(this.vibeGain); o.start(); }
    }
    if (this.ctx.state === 'suspended') { try { await this.ctx.resume(); } catch { /* autoplay */ } }
    return this.ctx.state === 'running';
  }

  // ---- arbiter: VIBE ducks ≥18 dB under speech; packet zeroes VIBE + TTS 150 ms either side
  _arbitrate() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vibeTarget = this.packetActive ? 0 : !this.vibeOn ? 0 : (this.speaking > 0 || this.recording) ? 0.05 * 0.12 : 0.05; // 0.12 = −18.4 dB
    const ttsTarget = this.packetActive ? 0 : 1;
    this.vibeGain.gain.cancelScheduledValues(t); this.vibeGain.gain.setTargetAtTime(vibeTarget, t, this.packetActive ? 0.02 : 0.25);
    this.ttsGain.gain.cancelScheduledValues(t); this.ttsGain.gain.setTargetAtTime(ttsTarget, t, 0.02);
  }
  async setVibe(on) { await this.ensureCtx(); this.vibeOn = on; this._arbitrate(); }

  // ---- microphone
  async listInputs() {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    const physical = devs.filter((d) => !VIRTUAL_RE.test(d.label));
    const real = physical.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications');
    return { all: devs, usable: real.length ? real : physical };
  }

  async openMic(deviceId) {
    await this.ensureCtx();
    if (!this.permissionChecked) {   // short permission grant, then enumerate with labels
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmp.getTracks().forEach((t) => t.stop()); this.permissionChecked = true;
    }
    const { usable } = await this.listInputs();
    if (!usable.length) throw new Error('no physical microphone found (virtual inputs filtered)');
    const pick = usable.find((d) => d.deviceId === deviceId) || usable[0];
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: pick.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    if (!this.workletLoaded) { await this.ctx.audioWorklet.addModule('/static/pcm-worklet.js'); this.workletLoaded = true; }
    if (this.src) this.src.disconnect();
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'pcm-capture');
    this.node.port.onmessage = (e) => { if (this.recording) this.chunks.push(e.data.pcm); else { this.pre.push(e.data.pcm); this.preLen += e.data.pcm.length; while (this.preLen > this.ctx.sampleRate * 0.4) this.preLen -= this.pre.shift().length; } this.onVu(e.data.rms, e.data.pcm.length / this.ctx.sampleRate); };
    const mute = this.ctx.createGain(); mute.gain.value = 0;
    this.src.connect(this.node); this.node.connect(mute); mute.connect(this.ctx.destination);
    this.deviceId = pick.deviceId; this.deviceLabel = pick.label || 'microphone';
    return { device: pick, usable };
  }

  // preroll: keep the last ~0.4 s before start() so Auto-VOX does not clip the first syllable
  start({ preroll = false } = {}) { this.chunks = preroll ? this.pre.slice() : []; this.pre = []; this.preLen = 0; this.recording = true; this._arbitrate(); }

  stop() {
    this.recording = false; this._arbitrate();
    const n = this.chunks.reduce((a, c) => a + c.length, 0); const all = new Float32Array(n);
    let o = 0; for (const c of this.chunks) { all.set(c, o); o += c.length; }
    this.chunks = [];
    const sr = this.ctx.sampleRate; const pcm16 = resampleTo16k(all, sr);
    let e = 0; for (let i = 0; i < pcm16.length; i++) e += pcm16[i] * pcm16[i];
    const rms = Math.sqrt(e / Math.max(1, pcm16.length)), dur = pcm16.length / 16000;
    return { wav: encodeWav16(pcm16), rms, dur, srcRate: sr };
  }

  // ---- Phonon briefing playback (WAV from server)
  async playWav(arrayBuf) {
    const ok = await this.ensureCtx(); if (!ok) throw new Error('autoplay-blocked');
    while (this.packetActive) await new Promise((r) => setTimeout(r, 100));
    const buf = await this.ctx.decodeAudioData(arrayBuf.slice(0));
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.ttsGain);
    this.speaking++; this._arbitrate();
    await new Promise((res) => { s.onended = res; s.start(); });
    this.speaking--; this._arbitrate();
  }

  // ---- ggwave packet TX (AUDIBLE_NORMAL, 48 kHz F32)
  async ggwave() {
    if (!this.gw) this.gw = await window.ggwave_factory();
    return this.gw;
  }

  async encodePacket(payload, proto = 'GGWAVE_PROTOCOL_AUDIBLE_FAST') {   // Round 11: FAST for 0x01 (44 chars) and 0x03 (103 chars); RX auto-detects
    const gw = await this.ggwave(); const p = gw.getDefaultParameters();
    p.sampleRateOut = 48000; p.sampleRateInp = 48000;
    const h = gw.init(p);
    if (h < 0) throw new Error('ggwave init failed');
    try {
      const raw = gw.encode(h, payload, gw.ProtocolId[proto], 25);
      return new Float32Array(raw.slice().buffer);   // copy out of WASM heap
    } finally { gw.free(h); }
  }

  async playPacket(payload, proto) {      // proto: ggwave protocol name (default AUDIBLE_FAST)
    if (!(await this.ensureCtx())) throw new Error('autoplay-blocked');
    const samples = await this.encodePacket(payload, proto);
    const buf = this.ctx.createBuffer(1, samples.length, 48000); buf.copyToChannel(samples, 0);
    this.packetActive = true; this._arbitrate();
    await new Promise((r) => setTimeout(r, 160));          // ≥150 ms silence before first sample
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.packetGain);
    await new Promise((res) => { s.onended = res; s.start(); });
    await new Promise((r) => setTimeout(r, 160));          // ≥150 ms after last sample
    this.packetActive = false; this._arbitrate();
    return { samples: samples.length, seconds: samples.length / 48000 };
  }
}
