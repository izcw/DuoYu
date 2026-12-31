import { liveQuery } from 'dexie';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement } from '@/shared/react';
import { clsx } from 'clsx';
import { getSyncPreference, setSyncPreference } from '../sync/preferences';
import { browser } from 'wxt/browser';
import EngineSelector from './EngineSelector';
import {
  getSearchEngine,
  getSearchUrl,
  isSearchEngineId,
  type SearchEngineId,
} from './engines';
import { useSearchSuggestions } from './useSearchSuggestions';

export default function SearchBox() {
  useSignals();
  const query = useSignal('');
  const engine = useSignal<SearchEngineId>('bing');
  const currentEngine = useComputed(() => getSearchEngine(engine.value));
  const wheelVisible = useSignal(false);
  const searchError = useSignal('');
  const opening = useSignal(false);
  const saveEngine = useRef(Promise.resolve());
  const pendingEngine = useRef<SearchEngineId | undefined>(undefined);
  useEffect(() => {
    const subscription = liveQuery(() =>
      getSyncPreference('searchEngine'),
    ).subscribe({
      next(value) {
        // An older read must not undo a selection that is still being saved.
        if (!pendingEngine.current || pendingEngine.current === value) {
          engine.value = isSearchEngineId(value) ? value : 'bing';
        }
      },
      error() {
        // The default engine remains usable if storage is unavailable.
      },
    });
    return () => subscription.unsubscribe();
  }, [engine]);
  function selectEngine(value: SearchEngineId) {
    pendingEngine.current = value;
    engine.value = value;
    searchError.value = '';
    // Serialize rapid selections so the final choice also wins on disk.
    const write = saveEngine.current
      .then(() => setSyncPreference('searchEngine', value))
      .catch(() => {
        if (saveEngine.current === write)
          searchError.value = '搜索引擎设置保存失败';
      })
      .finally(() => {
        if (saveEngine.current === write) pendingEngine.current = undefined;
      });
    saveEngine.current = write;
  }
  const focused = useSignal(false);
  const composing = useSignal(false);
  const dismissed = useSignal(false);
  const selected = useSignal<string | null>(null);
  const input = useElement<HTMLInputElement>();
  const form = useElement<HTMLFormElement>();
  const { suggestions, related, loading, failed, cancel } =
    useSearchSuggestions(query, composing);
  const options = useComputed(() => {
    const text = query.value.trim();
    const lower = text.toLocaleLowerCase();
    return text
      ? [
          text,
          ...suggestions.value.filter(
            (item) => item.toLocaleLowerCase() !== lower,
          ),
        ].slice(0, 10)
      : [];
  });
  const open = useComputed(
    () =>
      focused.value &&
      !wheelVisible.value &&
      !dismissed.value &&
      !composing.value &&
      options.value.length > 0,
  );
  useChange(open.value, (show, _, cleanup) => {
    if (!show) return;
    function updateRoom() {
      const el = form.value;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const viewport = window.visualViewport;
      const height = viewport
        ? viewport.height + viewport.offsetTop
        : innerHeight;
      let edge = height;
      // On narrow screens the corner controls can sit above the dock.
      // Keep them reachable by keyboard while the list is open.
      if (innerHeight > 540) {
        const controls = document.querySelectorAll<HTMLElement>(
          '.desktop-dock:not(.dock-hidden), .desktop-corner-actions, .home-nav-hint',
        );
        for (const control of controls) {
          const rect = control.getBoundingClientRect();
          if (
            rect.right > box.left &&
            rect.left < box.right &&
            rect.top > box.bottom
          )
            edge = Math.min(edge, rect.top);
        }
      }
      el.style.setProperty(
        '--suggestion-room',
        Math.max(100, edge - box.bottom - 20) + 'px',
      );
    }
    updateRoom();
    window.addEventListener('resize', updateRoom);
    window.visualViewport?.addEventListener('resize', updateRoom);
    document.addEventListener('desktop-page-change', updateRoom);
    cleanup(() => {
      window.removeEventListener('resize', updateRoom);
      window.visualViewport?.removeEventListener('resize', updateRoom);
      document.removeEventListener('desktop-page-change', updateRoom);
    });
  });
  const activeIndex = useComputed(() =>
    selected.value === null ? -1 : options.value.indexOf(selected.value),
  );
  // Scroll after the selected DOM option commits, including when ArrowUp
  // reopens a list dismissed with Escape.
  useChange([open.value, activeIndex.value] as const, ([visible, index]) => {
    if (visible && index >= 0)
      form.value
        ?.querySelector(`#bing-suggestion-${index}`)
        ?.scrollIntoView({ block: 'nearest' });
  });
  const feedback = useComputed(() =>
    loading.value
      ? '正在获取建议…'
      : failed.value
        ? '联想暂不可用，仍可直接搜索'
        : options.value.length === 1
          ? '暂无更多建议，回车搜索完整内容'
          : '↑ ↓ 选择 · Enter 搜索 · Esc 收起',
  );
  const compositionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const justComposed = useRef(false);
  useLayoutEffect(
    () => () => {
      clearTimeout(compositionTimer.current);
    },
    [],
  );
  useChange(query.value, () => {
    selected.value = null;
    dismissed.value = false;
    searchError.value = '';
  });
  useChange(options.value, (items) => {
    if (selected.value && !items.includes(selected.value))
      selected.value = null;
  });
  async function search(text = query.value) {
    await openResult(getSearchUrl(engine.value, text), text);
  }
  async function translate() {
    const text = query.value.trim();
    const target = /\p{Script=Han}/u.test(text) ? 'en' : 'zh';
    const url = new URL('https://fanyi.baidu.com/mtpe-individual/multimodal');
    url.searchParams.set('query', text);
    url.searchParams.set('lang', `auto2${target}`);
    await openResult(url.toString(), text);
  }
  async function openResult(url: string, text: string) {
    if (
      composing.value ||
      justComposed.current ||
      !text.trim() ||
      opening.value
    )
      return;
    cancel();
    dismissed.value = true;
    opening.value = true;
    searchError.value = '';
    try {
      await browser.tabs.create({ url });
    } catch {
      searchError.value = '未能打开搜索标签页，请重试。';
    } finally {
      opening.value = false;
    }
  }
  function submit() {
    search(
      open.value && selected.value !== null ? selected.value : query.value,
    );
  }
  function clear() {
    query.value = '';
    selected.value = null;
    cancel();
    input.value?.focus();
  }
  function onFocusOut(event: React.FocusEvent) {
    if (
      event.relatedTarget instanceof Node &&
      form.value?.contains(event.relatedTarget)
    )
      return;
    focused.value = false;
    selected.value = null;
  }
  function endComposition() {
    composing.value = false;
    justComposed.current = true;
    clearTimeout(compositionTimer.current);
    compositionTimer.current = setTimeout(() => {
      justComposed.current = false;
    }, 0);
  }
  function onKeydown(event: React.KeyboardEvent) {
    if (
      event.nativeEvent.isComposing ||
      composing.value ||
      justComposed.current ||
      event.keyCode === 229
    ) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      dismissed.value = true;
      selected.value = null;
    } else if (
      options.value.length &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    ) {
      event.preventDefault();
      dismissed.value = false;
      const index =
        activeIndex.value === -1
          ? event.key === 'ArrowDown'
            ? 0
            : options.value.length - 1
          : (activeIndex.value +
              (event.key === 'ArrowDown' ? 1 : -1) +
              options.value.length) %
            options.value.length;
      selected.value = options.value[index] ?? null;
    }
  }
  return (
    <form
      ref={form.attach}
      role="search"
      className={clsx('search-form', { 'wheel-visible': wheelVisible.value })}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onFocus={() => {
        focused.value = true;
      }}
      onBlur={onFocusOut}
    >
      <div data-liquid-card className="search-box liquid-glass">
        <EngineSelector
          value={engine.value}
          onValueChange={selectEngine}
          onVisibilityChange={(event) => {
            wheelVisible.value = event;
          }}
        />
        <input
          id="search-input"
          ref={input.attach}
          value={query.value}
          role="combobox"
          aria-label={`使用 ${currentEngine.value.name} 搜索`}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-controls={open.value ? 'bing-suggestions' : undefined}
          aria-expanded={open.value}
          aria-activedescendant={
            open.value && activeIndex.value >= 0
              ? `bing-suggestion-${activeIndex.value}`
              : undefined
          }
          placeholder="搜索，发现更多"
          autoComplete="off"
          autoCapitalize="off"
          enterKeyHint="search"
          spellCheck="false"
          maxLength={2000}
          onInput={(event) => {
            query.value = event.currentTarget.value;
          }}
          onFocus={() => {
            dismissed.value = false;
          }}
          onCompositionStart={() => {
            composing.value = true;
          }}
          onCompositionEnd={endComposition}
          onKeyDown={onKeydown}
        />
        {query.value ? (
          <button
            type="button"
            aria-label="清空搜索"
            title="清空"
            className="search-clear glass-control glass-interactive"
            onClick={clear}
          >
            <img src="/images/close.png" alt="" />
          </button>
        ) : null}
        <button
          type="submit"
          aria-label="开始搜索"
          title={`在新标签页使用 ${currentEngine.value.name} 搜索`}
          disabled={!query.value.trim() || composing.value || opening.value}
          className="search-submit glass-control glass-interactive"
          onClick={(event) => {
            event.preventDefault();
            search(query.value);
          }}
        >
          <img src="/images/search.png" alt="" className="search-action-icon" />
        </button>
      </div>
      {open.value ? (
        <div className="search-suggestions glass-surface">
          <button
            type="button"
            disabled={opening.value}
            title={`使用百度翻译：${query.value.trim()}`}
            className="translation-option glass-control glass-interactive"
            onClick={translate}
          >
            <span aria-hidden="true" className="translation-symbol">
              译
            </span>
            <span>翻译「{query.value.trim()}」</span>
            <small>百度翻译 ↗</small>
          </button>
          <ul
            id="bing-suggestions"
            role="listbox"
            aria-label="Bing 搜索建议"
            className="suggestion-list"
          >
            {options.value.map((suggestion, index) => (
              <li
                id={`bing-suggestion-${index}`}
                key={suggestion}
                role="option"
                tabIndex={-1}
                aria-selected={activeIndex.value === index}
                title={suggestion}
                className={clsx('glass-control glass-interactive', {
                  active: activeIndex.value === index,
                })}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  search(suggestion);
                }}
              >
                <img src="/images/search.png" alt="" />
                <span>{suggestion}</span>
                {index === 0 ? (
                  <small className="suggestion-kind">搜索</small>
                ) : related.value ? (
                  <small className="suggestion-kind">相关</small>
                ) : null}
              </li>
            ))}
          </ul>
          <p role="status" aria-live="polite" className="search-feedback">
            {feedback.value}
            {engine.value !== 'bing' ? (
              <span>{' · 联想由 Bing 提供'}</span>
            ) : null}
          </p>
        </div>
      ) : null}
      {searchError.value ? (
        <p role="alert" className="search-feedback">
          {searchError.value}
        </p>
      ) : null}
    </form>
  );
}
