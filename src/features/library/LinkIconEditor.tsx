import { useLayoutEffect, useRef, useImperativeHandle, Fragment } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './LinkIconEditor.css';
import { limitIconText } from '../../shared/icon-text';
import { iconForeground } from '../../shared/icon-material';
import { DESKTOP_GRID_CELL_WIDTH } from './grid-config';
import TextIcon from '../../shared/components/base/TextIcon';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon';
import { automaticIcon } from './auto-icon';
export type LinkIconEditorHandle = {
  refreshAutomatic: (select?: boolean) => Promise<void>;
};

type Props = {
  value: string;
  onValueChange: (next: string) => void;
  url: string;
  title: string;
  ref?: React.Ref<LinkIconEditorHandle>;
};
export default function LinkIconEditor(props: Props) {
  useSignals();
  const urlInput = useInput(props.url);
  const titleInput = useInput(props.title);
  const model = useInput(props.value);
  const previewRegion = useElement<HTMLElement>();
  const wallpaperPosition = useSignal({});
  const frame = useRef(0);
  const previousBounds = useRef('');
  function alignWallpaper() {
    const rect = previewRegion.value?.getBoundingClientRect();
    if (rect) {
      const bounds = [
        rect.left,
        rect.top,
        window.innerWidth,
        window.innerHeight,
      ].join(',');
      if (bounds !== previousBounds.current) {
        previousBounds.current = bounds;
        wallpaperPosition.value = {
          width: `${window.innerWidth}px`,
          height: `${window.innerHeight}px`,
          left: `${-rect.left}px`,
          top: `${-rect.top}px`,
        };
      }
    }
  }
  useLayoutEffect(() => {
    const element = previewRegion.peek();
    if (!element) return;
    const panel = element.closest('.base-dialog') || element;
    function schedule() {
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          alignWallpaper();
        });
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    observer.observe(panel);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    panel.addEventListener('transitionend', schedule);
    panel.addEventListener('animationend', schedule);
    alignWallpaper();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      panel.removeEventListener('transitionend', schedule);
      panel.removeEventListener('animationend', schedule);
    };
  }, [previewRegion]);
  const textEdited = useSignal(false);
  const mode = useSignal('auto'),
    text = useSignal(''),
    upload = useSignal(''),
    color = useSignal('');
  const pictureFilter = useSignal('');
  const hoveredPictureFilter = useSignal<string | null>(null);
  const previewPictureFilter = useComputed(
    () => hoveredPictureFilter.value ?? pictureFilter.value,
  );
  function selectPictureFilter(value: string) {
    pictureFilter.value = value;
  }
  const iconPadding = useSignal(4);
  const material = useSignal<'glass' | 'fill'>('glass');
  const materials = ['glass', 'fill'] as const;
  const hoveredColor = useSignal<string | null>(null);
  const previewColor = useComputed(() => hoveredColor.value ?? color.value);
  const editingText = useSignal(false);
  const textInput = useSignal<HTMLInputElement>();
  const selectionStart = useSignal(0),
    selectionEnd = useSignal(0);
  function syncTextSelection() {
    selectionStart.value = textInput.value?.selectionStart ?? 0;
    selectionEnd.value = textInput.value?.selectionEnd ?? 0;
  }
  useLayoutEffect(() => {
    document.addEventListener('selectionchange', syncTextSelection);

    return () => {
      document.removeEventListener('selectionchange', syncTextSelection);
    };
  }, []);
  function placeTextCaret(offset: number, extend: boolean) {
    const input = textInput.value;
    if (!input) return;
    const anchor = extend ? (input.selectionStart ?? offset) : offset;
    input.focus();
    input.setSelectionRange(Math.min(anchor, offset), Math.max(anchor, offset));
    syncTextSelection();
  }
  async function selectText(rowMaterial: 'glass' | 'fill') {
    if (material.value !== rowMaterial) {
      editingText.value = false;
      material.value = rowMaterial;
      mode.value = 'text';
      return;
    }
    if (mode.value !== 'text') {
      mode.value = 'text';
      return;
    }
    editingText.value = true;
    await afterLayout();
    textInput.value?.focus();
    textInput.value?.select();
    syncTextSelection();
  }
  useChange([mode.value, material.value] as const, () => {
    editingText.value = false;
  });
  const error = useSignal('');
  const fileInput = useElement<HTMLInputElement>();
  const refresh = useSignal(0);
  function automatic() {
    mode.value = 'auto';
    refresh.value++;
  }
  async function refreshAutomatic(select = true) {
    if (!/^https?:\/\/[^/]+\.[^/]+/i.test(urlInput.value.trim())) return;
    if (select) automatic();
    else refresh.value++;
    await automaticIcon(urlInput.value, refresh.value);
  }
  useImperativeHandle(props.ref, () => ({ refreshAutomatic }), []);
  const colorRows = [
    {
      name: '中性色',
      names: ['透明', '白色', '白灰', '灰色', '黑色'],
      values: ['', '#ffffff', '#e5e7eb', '#808080', '#000000'],
    },
    {
      name: '青',
      values: ['#01a0d8', '#03c7fb', '#54d6fa', '#92e2fb', '#cbeffe'],
    },
    {
      name: '蓝',
      values: ['#0062fe', '#3c87fd', '#74a6ff', '#a8c6ff', '#d3e1ff'],
    },
    {
      name: '靛紫',
      values: ['#4e22b3', '#5e2feb', '#864efd', '#b08dfc', '#d9c7fd'],
    },
    {
      name: '紫',
      values: ['#982abb', '#be37f3', '#d257fd', '#e391fd', '#eecaff'],
    },
    {
      name: '玫红',
      values: ['#ba2c5d', '#e63b7b', '#ee719e', '#f4a3c0', '#f8d3de'],
    },
    {
      name: '朱红',
      values: ['#ff4017', '#ff614e', '#fd8c81', '#ffb5ae', '#ffdad8'],
    },
    {
      name: '橙',
      values: ['#ff6a03', '#ff8647', '#ffa57d', '#fec5ab', '#ffe3d5'],
    },
    {
      name: '琥珀',
      values: ['#fdaa02', '#feb43f', '#fec776', '#ffd9a8', '#feebd2'],
    },
    {
      name: '金黄',
      values: ['#fcc800', '#fdcb3f', '#fed976', '#fde3a8', '#fef2d4'],
    },
    {
      name: '明黄',
      values: ['#fdfb43', '#fef769', '#fff893', '#fdfbb9', '#fdfcdb'],
    },
    {
      name: '黄绿',
      values: ['#d8ec37', '#e3ee64', '#eaf18f', '#f1f5b5', '#f5f9db'],
    },
    {
      name: '绿',
      values: ['#75bc3f', '#96d35f', '#b1dc8b', '#cce8b4', '#deedd5'],
    },
  ];
  const filterColors = [
    ['', '无'],
    ...colorRows.slice(1).map((row) => [row.values[0]!, row.name]),
    ['#ffffff', '白色'],
    ['#808080', '灰色'],
    ['#000000', '黑色'],
  ];
  function swatchName(row: (typeof colorRows)[number], index: number) {
    return (
      row.names?.[index] ||
      ['深', '较深', '标准', '较浅', '浅'][index] + row.name
    );
  }
  function swatchInk(value: string) {
    if (!value) return '#333';
    const rgb = [1, 3, 5].map((offset) =>
      parseInt(value.slice(offset, offset + 2), 16),
    );
    return rgb[0]! * 0.299 + rgb[1]! * 0.587 + rgb[2]! * 0.114 > 155
      ? '#333'
      : '#fff';
  }
  useLayoutEffect(() => {
    try {
      if (model.value.startsWith('duoyu-icon:')) {
        const data = JSON.parse(model.value.slice(11));
        mode.value = data.mode;
        text.value = data.text || '';
        textEdited.value =
          data.textEdited ?? (!!data.text && data.text !== '文');
        upload.value = data.mode === 'upload' ? data.image || '' : '';
        color.value = data.color || '';
        pictureFilter.value = data.pictureFilter || '';
        iconPadding.value = Math.max(
          0,
          Math.min(8, Number(data.padding ?? 4) || 0),
        );
        material.value = data.material === 'fill' ? 'fill' : 'glass';
      } else if (model.value) {
        mode.value = 'upload';
        upload.value = model.value;
      }
    } catch {
      /* Fall back to automatic. */
    }
  }, []);
  useChange(
    [
      mode.value,
      text.value,
      upload.value,
      color.value,
      textEdited.value,
      material.value,
      pictureFilter.value,
      iconPadding.value,
    ] as const,
    () => {
      text.value = limitIconText(text.value);
      props.onValueChange(
        'duoyu-icon:' +
          JSON.stringify({
            mode: mode.value,
            text: text.value,
            textEdited: textEdited.value,
            image: mode.value === 'upload' ? upload.value : '',
            color: color.value,
            material: material.value,
            pictureFilter: pictureFilter.value,
            padding: iconPadding.value,
          }),
      );
    },
  );
  useChange(
    [urlInput.value, titleInput.value],
    () => {
      if (!textEdited.value && urlInput.value.trim()) {
        text.value = limitIconText(titleInput.value.trim());
      }
    },
    { immediate: true },
  );
  const uploadRequest = useRef(0);
  useLayoutEffect(
    () => () => {
      uploadRequest.current++;
    },
    [],
  );
  function removeUpload() {
    uploadRequest.current++;
    upload.value = '';
    error.value = '';
    if (fileInput.value) fileInput.value.value = '';
    if (mode.value === 'upload') mode.value = 'auto';
  }
  async function choose(event: React.SyntheticEvent) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const request = ++uploadRequest.current;
    error.value = '';
    if (
      !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(
        file.type,
      ) ||
      file.size > 5 * 1024 * 1024
    ) {
      error.value = '请选择 5MB 以内的 PNG、JPEG、WebP 或 GIF 图片';
      return;
    }
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
      if (request !== uploadRequest.current) return;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const ctx = canvas.getContext('2d')!;
      const scale = Math.min(128 / bitmap.width, 128 / bitmap.height);
      ctx.drawImage(
        bitmap,
        (128 - bitmap.width * scale) / 2,
        (128 - bitmap.height * scale) / 2,
        bitmap.width * scale,
        bitmap.height * scale,
      );
      upload.value = canvas.toDataURL('image/png');
    } catch {
      if (request === uploadRequest.current)
        error.value = '图片无法读取，请重新选择';
    } finally {
      bitmap?.close();
    }
  }
  return (
    <>
      <fieldset className="link-icon-editor">
        <legend>图标</legend>
        <div aria-hidden="true" className="icon-type-hints">
          <span>自动获取</span>
          <span>{mode.value === 'text' ? '点击修改' : '文字图标'}</span>
          <span>{mode.value === 'upload' ? '点击上传' : '自定义上传'}</span>
        </div>
        <div ref={previewRegion.attach} className="icon-preview-board">
          <div aria-hidden="true" className="preview-wallpaper-clip">
            <span
              className="preview-wallpaper"
              style={wallpaperPosition.value}
            />
          </div>
          {materials.map((rowMaterial) => (
            <Fragment key={rowMaterial}>
              <div
                data-material={rowMaterial}
                data-transparent={!previewColor.value}
                role="group"
                aria-label={
                  rowMaterial === 'glass' ? '液态玻璃图标' : '填充图标'
                }
                className="icon-options"
                style={{ '--icon-padding': `${iconPadding.value}px` }}
              >
                <span aria-hidden="true" className="material-row-label">
                  {rowMaterial === 'glass' ? '液态玻璃' : '填充背景'}
                </span>
                <button
                  type="button"
                  aria-pressed={
                    mode.value === 'auto' && material.value === rowMaterial
                  }
                  title="选择自动图标"
                  onClick={() => {
                    material.value = rowMaterial;
                    mode.value = 'auto';
                  }}
                >
                  <span
                    className="cell-icon"
                    style={{
                      '--icon-hover-fill': previewColor.value || undefined,
                      '--icon-foreground': iconForeground(
                        rowMaterial,
                        previewColor.value,
                      ),
                    }}
                  >
                    {!props.url.trim() ? (
                      <WorkspaceFavicon
                        src="/icons/128.png"
                        title="默认扩展图标"
                        pictureFilter={previewPictureFilter.value || '#808080'}
                        className="default-site-logo"
                      />
                    ) : (
                      <WorkspaceFavicon
                        pictureFilter={previewPictureFilter.value}
                        key={refresh.value}
                        refreshKey={refresh.value}
                        title={props.title || '网址'}
                        pageUrl={props.url}
                        className="preview"
                        style={{
                          '--icon-hover-fill': previewColor.value || undefined,
                          '--icon-foreground': iconForeground(
                            rowMaterial,
                            previewColor.value,
                          ),
                        }}
                      />
                    )}
                  </span>
                  <span
                    title={props.title}
                    className="preview-title desktop-icon-caption"
                    style={{ width: `${DESKTOP_GRID_CELL_WIDTH - 16}px` }}
                  >
                    {props.title || '名称'}
                  </span>
                </button>
                <div
                  role="button"
                  tabIndex={0}
                  aria-pressed={
                    mode.value === 'text' && material.value === rowMaterial
                  }
                  aria-label="文字图标，再次点击编辑"
                  className="text-option"
                  onClick={() => {
                    selectText(rowMaterial);
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      event.target === event.currentTarget
                    ) {
                      event.preventDefault();
                      selectText(rowMaterial);
                    }
                    if (
                      event.key === ' ' &&
                      event.target === event.currentTarget
                    ) {
                      event.preventDefault();
                      selectText(rowMaterial);
                    }
                  }}
                >
                  <span
                    className="text-preview cell-icon"
                    style={{
                      '--icon-hover-fill': previewColor.value || undefined,
                      '--icon-foreground': iconForeground(
                        rowMaterial,
                        previewColor.value,
                      ),
                    }}
                  >
                    {editingText.value && material.value === rowMaterial ? (
                      <input
                        ref={(el) => {
                          if (el) textInput.value = el as HTMLInputElement;
                        }}
                        value={text.value}
                        aria-label="图标文字，中文最多6字，其他字符最多10个"
                        placeholder="文"
                        className="inline-icon-editor"
                        onChange={(event) => {
                          text.value = event.target.value;
                        }}
                        onInput={() => {
                          textEdited.value = true;
                        }}
                        onSelect={syncTextSelection}
                        onKeyUp={syncTextSelection}
                        onPointerUp={syncTextSelection}
                        onClick={(event) => {
                          event.stopPropagation();
                        }}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            editingText.value = false;
                          }
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            editingText.value = false;
                          }
                        }}
                        onBlur={() => {
                          editingText.value = false;
                        }}
                      />
                    ) : null}
                    <TextIcon
                      text={text.value}
                      editing={
                        editingText.value && material.value === rowMaterial
                      }
                      selectionStart={selectionStart.value}
                      selectionEnd={selectionEnd.value}
                      onCaret={placeTextCaret}
                    />
                  </span>
                  <span
                    title={props.title}
                    className="preview-title desktop-icon-caption"
                    style={{ width: `${DESKTOP_GRID_CELL_WIDTH - 16}px` }}
                  >
                    {props.title || '名称'}
                  </span>
                </div>
                <div className="upload-option">
                  <button
                    type="button"
                    aria-pressed={
                      mode.value === 'upload' && material.value === rowMaterial
                    }
                    onClick={() => {
                      mode.value === 'upload' && material.value === rowMaterial
                        ? fileInput.value?.click()
                        : (mode.value = 'upload');
                      material.value = rowMaterial;
                    }}
                  >
                    {upload.value ? (
                      <span
                        className="cell-icon"
                        style={{
                          '--icon-hover-fill': previewColor.value || undefined,
                          '--icon-foreground': iconForeground(
                            rowMaterial,
                            previewColor.value,
                          ),
                        }}
                      >
                        <WorkspaceFavicon
                          pictureFilter={previewPictureFilter.value}
                          src={upload.value}
                          title="上传"
                          className="preview"
                          style={{
                            '--icon-hover-fill':
                              previewColor.value || undefined,
                            '--icon-foreground': iconForeground(
                              rowMaterial,
                              previewColor.value,
                            ),
                          }}
                        />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="text-preview cell-icon"
                        style={{
                          '--icon-hover-fill': previewColor.value || undefined,
                          '--icon-foreground': iconForeground(
                            rowMaterial,
                            previewColor.value,
                          ),
                        }}
                      >
                        <img
                          src="/images/upload-icon.png"
                          alt=""
                          draggable="false"
                          className="upload-placeholder"
                        />
                      </span>
                    )}
                    <span
                      title={props.title}
                      className="preview-title desktop-icon-caption"
                      style={{ width: `${DESKTOP_GRID_CELL_WIDTH - 16}px` }}
                    >
                      {props.title || '名称'}
                    </span>
                  </button>
                  {upload.value ? (
                    <button
                      type="button"
                      aria-label="删除此图片"
                      title="删除此图片"
                      className="remove-upload"
                      onClick={(event) => {
                        event.stopPropagation();
                        removeUpload();
                      }}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                      }}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="14"
                        height="14"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
                      </svg>
                    </button>
                  ) : null}
                </div>
              </div>
            </Fragment>
          ))}
        </div>
        <input
          ref={fileInput.attach}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={choose}
        />
        {error.value ? <p role="alert">{error.value}</p> : null}
      </fieldset>
      <div className="color-controls-row">
        <fieldset>
          <legend>背景颜色</legend>
          <div
            aria-label="背景颜色"
            className="color-grid"
            onPointerLeave={() => {
              hoveredColor.value = null;
            }}
            onBlur={() => {
              hoveredColor.value = null;
            }}
          >
            {colorRows.map((row) => (
              <div
                key={row.name}
                role="group"
                aria-label={row.name}
                className="color-row"
              >
                {row.values.map((value, index) => (
                  <button
                    key={value}
                    type="button"
                    title={swatchName(row, index)}
                    aria-label={swatchName(row, index)}
                    aria-pressed={color.value === value}
                    className={clsx({ transparent: !value })}
                    style={{
                      backgroundColor: value || '#fff',
                      color: swatchInk(value),
                    }}
                    onPointerEnter={() => {
                      hoveredColor.value = value;
                    }}
                    onFocus={() => {
                      hoveredColor.value = value;
                    }}
                    onClick={() => {
                      color.value = value;
                    }}
                  >
                    {color.value === value ? '✓' : ''}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </fieldset>
        {mode.value !== 'text' ? (
          <fieldset>
            <legend>图片滤镜</legend>
            <div
              role="group"
              aria-label="图片滤镜"
              className="filter-grid color-grid"
              onPointerLeave={() => {
                hoveredPictureFilter.value = null;
              }}
              onBlur={() => {
                hoveredPictureFilter.value = null;
              }}
            >
              {filterColors.map(([value, label]) => (
                <div key={value} className="color-row">
                  <button
                    type="button"
                    aria-label={`图片滤镜：${label}`}
                    title={label}
                    aria-pressed={pictureFilter.value === value}
                    className={clsx({ transparent: !value })}
                    style={{
                      backgroundColor: value || '#fff',
                      color: swatchInk(value || ''),
                    }}
                    onPointerEnter={() => {
                      hoveredPictureFilter.value = value || '';
                    }}
                    onFocus={() => {
                      hoveredPictureFilter.value = value || '';
                    }}
                    onClick={() => {
                      selectPictureFilter(value || '');
                    }}
                  >
                    {pictureFilter.value === value ? '✓' : ''}
                  </button>
                </div>
              ))}
            </div>
          </fieldset>
        ) : null}
      </div>
      {mode.value !== 'text' ? (
        <fieldset className="icon-padding-control">
          <legend>图标内边距</legend>
          <div
            className="padding-slider"
            style={{
              '--padding-progress': `${(iconPadding.value / 8) * 100}%`,
              '--padding-fraction': iconPadding.value / 8,
            }}
          >
            <div aria-hidden="true" className="padding-track">
              {[0, 2, 4, 6, 8].map((value) => (
                <i
                  key={value}
                  className={clsx({ passed: value <= iconPadding.value })}
                />
              ))}
            </div>
            <input
              value={iconPadding.value}
              type="range"
              min="0"
              max="8"
              step="2"
              aria-label="图标内边距"
              aria-valuetext={`${iconPadding.value}px`}
              onChange={(event) => {
                iconPadding.value = event.target.valueAsNumber;
              }}
            />
            <output aria-hidden="true" className="padding-tooltip">
              {iconPadding.value}px
            </output>
          </div>
        </fieldset>
      ) : null}
    </>
  );
}
