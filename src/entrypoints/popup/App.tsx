import { browser } from 'wxt/browser';

export default function App() {
  return (
    <main className="popup-panel" aria-label="多鱼">
      <header className="popup-header">
        <img src="/icons/48.png" width="28" height="28" alt="多鱼" />
        <span className="popup-version" aria-label="版本">
          {browser.runtime.getManifest().version}
        </span>
      </header>
    </main>
  );
}
