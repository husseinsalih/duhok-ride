// All sounds are made in the browser, so there are no audio files.
export function createSound(button) {
  let ctx, out, wind, engine, engineGain, noise;
  let muted = false, sinceTick = 0, sinceHorn = 10;

  const start = () => {
    if (!ctx) {
      ctx = new AudioContext();
      out = ctx.createGain();
      out.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      noise.getChannelData(0).forEach((_, i, data) => { data[i] = Math.random() * 2 - 1; });

      const air = ctx.createBufferSource();
      air.buffer = noise;
      air.loop = true;
      wind = ctx.createGain();
      wind.gain.value = 0;
      air.connect(filter('lowpass', 600)).connect(wind).connect(out);
      air.start();

      engine = ctx.createOscillator();
      engine.type = 'sawtooth';
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engine.connect(filter('lowpass', 220)).connect(engineGain).connect(out);
      engine.start();
    }
    if (!document.hidden) ctx.resume();
  };
  const filter = (type, frequency) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    return f;
  };
  // A short sound that fades out. `node` is an oscillator or a noise source.
  const burst = (node, through, volume, seconds) => {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + seconds);
    (through ? node.connect(through) : node).connect(gain).connect(out);
    node.start();
    node.stop(ctx.currentTime + seconds);
  };
  const hiss = () => Object.assign(ctx.createBufferSource(), { buffer: noise });
  const tone = (frequency) => {
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = frequency;
    return o;
  };

  const toggle = () => {
    muted = !muted;
    button.textContent = muted ? '🔇' : '🔊';
    button.setAttribute('aria-pressed', muted);
    start();
    out.gain.value = muted ? 0 : 1;
  };
  button.addEventListener('click', () => { button.blur(); toggle(); });
  for (const type of ['keydown', 'pointerup', 'click']) addEventListener(type, start);
  addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey) toggle(); });
  document.addEventListener('visibilitychange', () => (document.hidden ? ctx?.suspend() : ctx?.resume()));

  return {
    update(dt, { speed, pedal, nearestCar, carWaiting }) {
      if (ctx?.state !== 'running') return;
      wind.gain.value = Math.min(1, speed / 10) * 0.25;
      engine.frequency.value = 55 + Math.max(0, 30 - nearestCar);
      engineGain.gain.value = Math.max(0, 1 - nearestCar / 30) * 0.18;
      sinceTick += dt;
      if (speed > 0.5 && sinceTick > (pedal ? 0.9 : 0.35) / speed) { // chain when pedalling, freewheel when not
        sinceTick = 0;
        burst(hiss(), filter('highpass', 3000), pedal ? 0.05 : 0.09, 0.03);
      }
      sinceHorn += dt;
      if (carWaiting && sinceHorn > 4) {
        sinceHorn = 0;
        burst(tone(392), null, 0.08, 0.4);
        burst(tone(494), null, 0.08, 0.4);
      }
    },
    crash() {
      if (ctx?.state === 'running') burst(hiss(), filter('lowpass', 500), 0.9, 0.5);
    },
    state: () => ctx?.state ?? 'not started',
  };
}
