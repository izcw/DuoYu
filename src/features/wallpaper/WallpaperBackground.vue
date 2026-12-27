<script setup lang="ts">
import { saveWallpaperPreview } from './wallpaper-preview';
const props = defineProps<{desktop: string}>();
import WallpaperSurface from './WallpaperSurface.vue';
import { onMounted, onUnmounted, ref } from 'vue';
import { getDailyWallpaperUrl } from './wallpaper';
import {
  prepareWallpaperImage,
  readDailyCache,
  prepareDailyWallpaper,
} from './wallpaper-cache';
import type { WallpaperRecord } from '../../shared/storage/database';

const source = ref('');
const loaded = ref(false);
const failed = ref(false);
let timer: ReturnType<typeof setInterval> | undefined;
const controller = new AbortController();
let displayedSource = '';
const cachedWallpaper = readDailyCache();
let pending = false;
let retryAfter = 0;
let revision = 0;

function display(
  record: WallpaperRecord,
  { url: next, image }: Awaited<ReturnType<typeof prepareWallpaperImage>>,
  request: number,
) {
  if (controller.signal.aborted || request !== revision) {
    URL.revokeObjectURL(next);
    return;
  }
  const previous = source.value;
  source.value = next;
  // Keep the original image available for wallpaper-store previews only.
  document.documentElement.style.setProperty(
    '--desktop-wallpaper-image',
    `url("${next}")`,
  );
  document.documentElement.dataset.desktopWallpaper = 'ready';
  loaded.value = true;
  displayedSource = record.sourceUrl;
  failed.value = false;
  if (previous) URL.revokeObjectURL(previous);
  // The validated image is already decoded. Reuse it for the startup thumbnail.
  saveWallpaperPreview(
    image,
    record.contentHash || record.sourceUrl,
    record.sourceUrl,
    props.desktop === 'default' ? 'duoyu:wallpaper-preview' : 'duoyu:desktop-preview:' + props.desktop,
  );
}
async function update() {

  const next = getDailyWallpaperUrl();
  if (
    pending ||
    controller.signal.aborted ||
    displayedSource === next ||
    Date.now() < retryAfter
  )
    return;
  pending = true;
  const request = revision;
  try {
    const prepared = await prepareDailyWallpaper(next, controller.signal);
    display(prepared.record, prepared, request);
    retryAfter = 0;
  } catch {
    if (!controller.signal.aborted) {
      failed.value = !source.value;
      retryAfter = Date.now() + 5 * 60_000;
    }
  } finally {
    pending = false;
    if (request !== revision && !controller.signal.aborted) void update();
  }
}
function online() {
  retryAfter = 0;
  void update();
}
onMounted(async () => {
  window.addEventListener('online', online);

  const request = revision;
  const cached = await cachedWallpaper;
  if (controller.signal.aborted) return;
  if (cached) {
    try {
      display(cached, await prepareWallpaperImage(cached.blob), request);
    } catch {
      // Fall through to the network if the stored image cannot be decoded.
    }
  }
  if (controller.signal.aborted) return;
  void update();
  timer = setInterval(() => void update(), 60_000);
});
onUnmounted(() => {
  revision++;
  controller.abort();
  clearInterval(timer);
  window.removeEventListener('online', online);

  document.documentElement.style.removeProperty('--desktop-wallpaper-image');
  delete document.documentElement.dataset.desktopWallpaper;
  document.documentElement.removeAttribute('data-bright-wallpaper');
  if (source.value) URL.revokeObjectURL(source.value);
});
</script>

<template>
  <WallpaperSurface :source="source" :loaded="loaded" @error="failed = true" />
  <p v-if="failed" class="wallpaper-status" role="status">
    壁纸暂未加载，已使用默认背景
  </p>
</template>
