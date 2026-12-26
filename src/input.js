const KEYS = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
};

// Returns a reader for { pedal, brake, steer }, so touch controls can plug in later.
export function createInput(onReset) {
  const held = new Set();
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyR') onReset();
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.add(e.code);
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  
  // Touch: each finger (pointerId) holds one button, so pedal and steer work together.
  const touches = new Map();
  if (navigator.maxTouchPoints > 0) document.body.classList.add('touch');
  const release = (id) => {
    touches.get(id)?.classList.remove('on');
    touches.delete(id);
  };
  for (const button of document.querySelectorAll('[data-act]')) {
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (button.dataset.act === 'reset') return onReset();
      touches.set(e.pointerId, button);
      button.classList.add('on');
    });
  }
  addEventListener('pointerup', (e) => release(e.pointerId));
  addEventListener('pointercancel', (e) => release(e.pointerId));
  addEventListener('contextmenu', (e) => e.preventDefault());

  const clear = () => {
    held.clear();
    [...touches.keys()].forEach(release);
  };
  addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);

  return () => {
    const on = new Set([...held].map((code) => KEYS[code]));
    touches.forEach((button) => on.add(button.dataset.act));
    return { pedal: on.has('up'), brake: on.has('down'), steer: on.has('left') - on.has('right') };
  };
}
