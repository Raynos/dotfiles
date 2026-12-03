// agent-browser init script (config.json initScripts): pages an agent drives
// draw at most 30 frames a second. The org's demos are three.js/WebGL games
// whose requestAnimationFrame loop otherwise runs at 60 fps in every headless
// Chrome, so a few agents browsing at once used most of the Mac's CPU and GPU
// (2026-12-03). Games step by elapsed time, so they still play right, only
// smoother frames are dropped. A check that must measure real frame rates
// overrides it: AGENT_BROWSER_INIT_SCRIPTS=/dev/null agent-browser ...
(() => {
  if (window.__agentFpsCap) return;
  const FPS = 30;
  window.__agentFpsCap = FPS;
  const step = 1000 / FPS;
  const raf = window.requestAnimationFrame.bind(window);
  let waiting = new Map();
  let id = 0;
  let scheduled = false;
  let last = -Infinity;

  const flush = (t) => {
    const early = step - (t - last);
    if (early > 1) {
      setTimeout(() => raf(flush), early - 1);
      return;
    }
    last = t;
    scheduled = false;
    const run = waiting;
    waiting = new Map();
    for (const cb of run.values()) {
      try {
        cb(t);
      } catch (err) {
        setTimeout(() => {
          throw err;
        });
      }
    }
  };

  window.requestAnimationFrame = (cb) => {
    waiting.set(++id, cb);
    if (!scheduled) {
      scheduled = true;
      raf(flush);
    }
    return id;
  };
  window.cancelAnimationFrame = (handle) => {
    waiting.delete(handle);
  };
})();
