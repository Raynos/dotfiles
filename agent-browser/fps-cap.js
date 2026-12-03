// agent-browser init script: a page an agent drives draws at most FPS frames a
// second. Agents' three.js/WebGL games otherwise run their requestAnimationFrame
// loop flat out in every headless Chrome, and a few agents browsing at once used
// most of the Mac's CPU and GPU (2026-12-03). Games step by elapsed time, so they
// still play right.
//
// install.sh renders fps-30.js and fps-60.js into
// /Users/Shared/agent-browser/ from this file (FPS replaced). config.json loads
// fps-30.js, so 30 is the default (Jake, 2026-12-03: "the agent can choose
// 30, 60, 120 and default is 30"). Headless Chrome never draws past 60, so
// there is no 120 (measured 2026-12-03). See README.md for choosing 60.
(() => {
  if (window.__agentFpsCap) return;
  const FPS = 30; // replaced per rendered file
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
