import { defineAsyncComponent, type Component } from 'vue';
import Home from '@icon-park/vue-next/es/icons/Home';
import Bookmark from '@icon-park/vue-next/es/icons/Bookmark';
import Star from '@icon-park/vue-next/es/icons/Star';
import Heart from '@icon-park/vue-next/es/icons/Like';
import Folder from '@icon-park/vue-next/es/icons/Folder';
import Briefcase from '@icon-park/vue-next/es/icons/Briefcase';
import Code from '@icon-park/vue-next/es/icons/Terminal';
import Notes from '@icon-park/vue-next/es/icons/Notes';
import Search from '@icon-park/vue-next/es/icons/Search';
import Setting from '@icon-park/vue-next/es/icons/Setting';
import Add from '@icon-park/vue-next/es/icons/Add';
import Notebook from '@icon-park/vue-next/es/icons/Notebook';
import Leaf from '@icon-park/vue-next/es/icons/Leaf';

export const pageIconGroups = [
  {
    name: '常用收藏',
    icons: [
      { id: 'Home', label: '首页' },
      { id: 'Bookmark', label: '收藏' },
      { id: 'Star', label: '星标' },
      { id: 'Heart', label: '喜爱' },
      { id: 'Folder', label: '文件夹' },
      { id: 'Search', label: '搜索' },
      { id: 'Pin', label: '图钉' },
      { id: 'Key', label: '钥匙' },
      { id: 'Flag', label: '旗帜' },
      { id: 'BellRing', label: '提醒' },
      { id: 'LinkOne', label: '链接' },
      { id: 'Tag', label: '标记' },
      { id: 'Lock', label: '锁' },
      { id: 'Crown', label: '皇冠' },
      { id: 'Diamond', label: '钻石' },
      { id: 'Inbox', label: '收纳盒' },
    ],
  },
  {
    name: '办公与效率',
    icons: [
      { id: 'Briefcase', label: '工作' },
      { id: 'Calendar', label: '日历' },
      { id: 'Notes', label: '笔记' },
      { id: 'Mail', label: '邮件' },
      { id: 'Message', label: '消息' },
      { id: 'Peoples', label: '团队' },
      { id: 'ChartHistogram', label: '图表' },
      { id: 'Finance', label: '财经' },
      { id: 'Wallet', label: '钱包' },
      { id: 'Printer', label: '打印机' },
      { id: 'Pencil', label: '铅笔' },
      { id: 'Notebook', label: '手册' },
      { id: 'Calculator', label: '计算器' },
      { id: 'Timer', label: '计时器' },
      { id: 'Clipboard', label: '剪贴板' },
      { id: 'Schedule', label: '日程' },
    ],
  },
  {
    name: '科技与学习',
    icons: [
      { id: 'Computer', label: '电脑' },
      { id: 'Code', label: '编程' },
      { id: 'Setting', label: '设置' },
      { id: 'School', label: '学习' },
      { id: 'Book', label: '阅读' },
      { id: 'Keyboard', label: '键盘' },
      { id: 'Mouse', label: '鼠标' },
      { id: 'Chip', label: '芯片' },
      { id: 'CloudStorage', label: '云存储' },
      { id: 'DatabaseSetting', label: '数据库' },
      { id: 'Microscope', label: '显微镜' },
      { id: 'Rocket', label: '火箭' },
      { id: 'Cpu', label: '处理器' },
      { id: 'Robot', label: '机器人' },
      { id: 'Telescope', label: '望远镜' },
      { id: 'Experiment', label: '实验' },
    ],
  },
  {
    name: '影音与创作',
    icons: [
      { id: 'Music', label: '音乐' },
      { id: 'VideoCamera', label: '视频' },
      { id: 'Picture', label: '图片' },
      { id: 'GameHandle', label: '游戏' },
      { id: 'Camera', label: '相机' },
      { id: 'Headset', label: '耳机' },
      { id: 'Film', label: '胶片' },
      { id: 'Piano', label: '钢琴' },
      { id: 'Microphone', label: '麦克风' },
      { id: 'Speaker', label: '音箱' },
      { id: 'RecordDisc', label: '唱片' },
      { id: 'Movie', label: '电影' },
      { id: 'GraphicDesign', label: '平面设计' },
      { id: 'Paint', label: '涂绘' },
      { id: 'ColorFilter', label: '滤色' },
      { id: 'VolumeUp', label: '音量' },
    ],
  },
  {
    name: '生活与休闲',
    icons: [
      { id: 'User', label: '个人' },
      { id: 'ShoppingBag', label: '购物' },
      { id: 'Cup', label: '生活' },
      { id: 'Sun', label: '阳光' },
      { id: 'Moon', label: '月亮' },
      { id: 'CoffeeMachine', label: '咖啡机' },
      { id: 'Cake', label: '蛋糕' },
      { id: 'Gift', label: '礼物' },
      { id: 'Basketball', label: '篮球' },
      { id: 'Umbrella', label: '雨伞' },
      { id: 'Trophy', label: '奖杯' },
      { id: 'IceCream', label: '冰淇淋' },
      { id: 'Teapot', label: '茶壶' },
      { id: 'Hamburger', label: '汉堡' },
      { id: 'Soccer', label: '足球' },
      { id: 'Bread', label: '面包' },
    ],
  },
  {
    name: '旅行与自然',
    icons: [
      { id: 'Globe', label: '世界' },
      { id: 'Airplane', label: '旅行' },
      { id: 'Car', label: '汽车' },
      { id: 'Compass', label: '指南针' },
      { id: 'MapDraw', label: '地图' },
      { id: 'Sailboat', label: '帆船' },
      { id: 'Train', label: '火车' },
      { id: 'Tent', label: '帐篷' },
      { id: 'Mountain', label: '山峰' },
      { id: 'Leaf', label: '叶子' },
      { id: 'Bus', label: '公交' },
      { id: 'Ship', label: '轮船' },
      { id: 'Luggage', label: '行李箱' },
      { id: 'Tree', label: '树木' },
      { id: 'BeachUmbrella', label: '沙滩' },
      { id: 'Passport', label: '护照' },
    ],
  },
];
export const pageIcons = pageIconGroups.flatMap((group) => group.icons);

const known = new Set(pageIcons.map((icon) => icon.id));
const components = new Map<string, Component>([
  ['Home', Home],
  ['Bookmark', Bookmark],
  ['Star', Star],
  ['Heart', Heart],
  ['Folder', Folder],
  ['Briefcase', Briefcase],
  ['Code', Code],
  ['Notes', Notes],
  ['Search', Search],
  ['Setting', Setting],
  ['Add', Add],
  ['Notebook', Notebook],
  ['Leaf', Leaf],
]);

export function pageIconName(id?: string) {
  return id && (id === 'Add' || known.has(id)) ? id : 'Bookmark';
}

type AdditionalIcon = keyof typeof import('./additional-page-icons');

export function pageIcon(id?: string) {
  const name = pageIconName(id);
  let icon = components.get(name);
  if (!icon) {
    icon = defineAsyncComponent(async () => {
      const library = await import('./additional-page-icons');
      return library[name as AdditionalIcon] || Bookmark;
    });
    components.set(name, icon);
  }
  return icon;
}
