import { useSyncExternalStore } from 'react';
import { browser } from 'wxt/browser';

// Only mounted controls request the GPU. A fresh new tab, workspace and notes
// don't pay for the shader unless the user opens a dialog that needs it.
const sessionKey = 'duoyu:glass:cb477fd';
let ready = false;
let started = false;
const listeners = new Set<() => void>();

function prepareProgram() {
  return new Promise<boolean>((resolve) => {
    // Chrome keeps a compiling SharedWorker alive through a quick reload.
    // Browsers without this option use the standard shared lifetime.
    const worker = new SharedWorker(
      new URL('./prepare.worker.ts', import.meta.url),
      {
        extendedLifetime: true,
      } as WorkerOptions & { extendedLifetime: boolean },
    );
    const stop = (success: boolean) => {
      clearTimeout(timeout);
      worker.port.close();
      resolve(success);
    };
    const timeout = window.setTimeout(() => stop(false), 20000);
    worker.onerror = () => stop(false);
    worker.port.onmessage = (event) => stop(event.data === true);
  });
}

async function prepareOnce() {
  // A second tab can open while the first compiles. Do not link two copies on
  // a cold GPU. The GPU cache can be lost on exit, so never persist to disk.
  return navigator.locks.request(sessionKey, async () => {
    const saved = await browser.storage.session.get(sessionKey);
    if (saved[sessionKey] === true) return true;
    const linked = await prepareProgram();
    if (linked) await browser.storage.session.set({ [sessionKey]: true });
    return linked;
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void prepareOnce()
      .then((linked) => {
        if (!linked) return;
        ready = true;
        for (const notify of listeners) notify();
      })
      .catch(() => {
        // Unsupported WebGL, lost context or an invalidated extension. The
        // upstream component retains its functional first-paint CSS.
      });
  }
  return () => {
    listeners.delete(listener);
  };
}

export function useGlassReady() {
  return useSyncExternalStore(
    subscribe,
    () => ready,
    () => false,
  );
}
