<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';

const now = ref(new Date());
const pad = (value: number) => String(value).padStart(2, '0');
const time = computed(
  () =>
    `${pad(now.value.getHours())}:${pad(now.value.getMinutes())}:${pad(now.value.getSeconds())}`,
);
const today = ref(now.value);
const date = computed(
  () =>
    `${pad(today.value.getMonth() + 1)}月${pad(today.value.getDate())}日  星期${'日一二三四五六'[today.value.getDay()]}`,
);
const lunarFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
  month: 'long',
  day: 'numeric',
});
const lunarDays = [
  '初一',
  '初二',
  '初三',
  '初四',
  '初五',
  '初六',
  '初七',
  '初八',
  '初九',
  '初十',
  '十一',
  '十二',
  '十三',
  '十四',
  '十五',
  '十六',
  '十七',
  '十八',
  '十九',
  '二十',
  '廿一',
  '廿二',
  '廿三',
  '廿四',
  '廿五',
  '廿六',
  '廿七',
  '廿八',
  '廿九',
  '三十',
];
const lunarDate = computed(() => {
  const parts = lunarFormatter.formatToParts(today.value);
  const month = parts.find((part) => part.type === 'month')?.value ?? '';
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  return `${month}${lunarDays[day - 1] ?? ''}`;
});
let timer: ReturnType<typeof setTimeout> | undefined;
function tick() {
  clearTimeout(timer);
  if (document.hidden) return;
  const current = new Date();
  if (current.toDateString() !== today.value.toDateString())
    today.value = current;
  now.value = current;
  timer = setTimeout(tick, 1000 - current.getMilliseconds());
}
onMounted(() => {
  document.addEventListener('visibilitychange', tick);
  tick();
});
onUnmounted(() => {
  document.removeEventListener('visibilitychange', tick);
  clearTimeout(timer);
});
</script>

<template>
  <div class="clock">
    <p class="clock-date">
      <span>{{ date }}</span>
      <span class="clock-lunar">农历{{ lunarDate }}</span>
    </p>
    <time class="clock-time">{{ time }}</time>
  </div>
</template>
