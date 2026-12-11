/**
 * 設定檔：Notion 欄位名稱、餐別、預設目標等。
 *
 * 機密資料（LINE token、Notion token、資料庫 ID）不要寫在這裡，
 * 一律放在 Apps Script 的「專案設定 → 指令碼屬性」，這樣程式碼可以安全地放上 GitHub。
 *
 * 欄位名稱可以填一個字串或多個候選名稱（陣列）。比對時會忽略空白、全形/半形括號與大小寫，
 * 所以「重量(g)」和「重量 (g)」會被視為同一個欄位。Notion 裡不存在的欄位會自動略過，不會報錯。
 */
const CONFIG = {
  NOTION_VERSION: '2022-06-28',
  TZ: 'Asia/Taipei',

  // 凌晨 4 點前算前一天
  DAY_START_HOUR: 4,

  // 最多可以補登幾天前的紀錄（例如「昨天 晚餐 滷肉飯」「12/9 體重 65」）
  BACKFILL_MAX_DAYS: 31,

  // 「每日健康紀錄」頁面標題格式，例如 261208
  DAILY_TITLE_FORMAT: 'yyMMdd',

  MEALS: ['早餐', '午餐', '晚餐', '點心', '宵夜'],
  MEAL_ALIASES: { 中餐: '午餐', 消夜: '宵夜', 零食: '點心', 下午茶: '點心', 早午餐: '午餐' },
  MEAL_EMOJI: { 早餐: '🍳', 午餐: '🍱', 晚餐: '🍲', 點心: '🍪', 宵夜: '🌙' },

  // 「每日健康紀錄」資料庫欄位
  DAILY: {
    date: '日期',
    weight: '體重',
    bodyFat: ['體脂', '體脂率'],
    water: ['飲水量', '飲水量 (ml)'],
    sleep: ['睡眠時間', '睡眠時間 (h)'],
    exercise: ['運動時間', '運動時間 (min)'],
    note: '備註',
  },

  // 「飲食明細」資料庫欄位
  MEAL: {
    date: '日期',
    meal: '餐別',
    relation: '每日記錄',
    method: '估算方式',
    note: '備註',
    multiplier: '份量',
  },

  // 「估算方式」欄位要填的值
  METHOD_LIBRARY: '食物庫',
  METHOD_MANUAL: '手動輸入',

  // 營養素：meal = 飲食明細欄位，food = 食物庫欄位，aliases = LINE 訊息可以用的關鍵字
  // slash = 斜線格式「熱量/蛋白/脂肪/碳水/鈉/纖維/糖」的位置（從 0 開始）
  NUTRIENTS: [
    { key: 'kcal', label: '熱量', unit: 'kcal', meal: '熱量 (kcal)', food: '熱量 (kcal)', aliases: ['熱量', '卡路里', '大卡', 'kcal', '卡'], slash: 0 },
    { key: 'protein', label: '蛋白質', unit: 'g', meal: '蛋白質 (g)', food: '蛋白質 (g)', aliases: ['蛋白質', '蛋白'], slash: 1 },
    { key: 'fat', label: '脂肪', unit: 'g', meal: '脂肪 (g)', food: '脂肪 (g)', aliases: ['脂肪', '油脂'], slash: 2 },
    { key: 'carbs', label: '碳水', unit: 'g', meal: '碳水 (g)', food: '碳水 (g)', aliases: ['碳水化合物', '碳水', '醣類'], slash: 3 },
    { key: 'sodium', label: '鈉', unit: 'mg', meal: '鈉 (mg)', food: '鈉 (mg)', aliases: ['鈉'], slash: 4 },
    { key: 'fiber', label: '膳食纖維', unit: 'g', meal: ['膳食纖維 (g)', '纖維 (g)'], food: ['膳食纖維 (g)', '纖維 (g)'], aliases: ['膳食纖維', '纖維'], slash: 5 },
    { key: 'sugar', label: '糖', unit: 'g', meal: '糖 (g)', food: '糖 (g)', aliases: ['糖'], slash: 6 },
    { key: 'satFat', label: '飽和脂肪', unit: 'g', meal: '飽和脂肪 (g)', food: '飽和脂肪 (g)', aliases: ['飽和脂肪', '飽和'] },
    { key: 'addedSugar', label: '添加糖', unit: 'g', meal: '添加糖 (g)', food: '添加糖 (g)', aliases: ['添加糖'] },
    { key: 'magnesium', label: '鎂', unit: 'mg', meal: '鎂 (mg)', food: '鎂 (mg)', aliases: ['鎂'] },
    { key: 'iron', label: '鐵', unit: 'mg', meal: '鐵 (mg)', food: '鐵 (mg)', aliases: ['鐵'] },
  ],

  // 身體數據指令：mode = 'set' 直接覆寫，'add' 累加（例如喝水 500 會加到今天的總量）
  METRICS: [
    { key: 'weight', label: '體重', unit: 'kg', aliases: ['體重'], mode: 'set', emoji: '⚖️' },
    { key: 'bodyFat', label: '體脂', unit: '%', aliases: ['體脂肪', '體脂率', '體脂'], mode: 'set', emoji: '📉' },
    { key: 'water', label: '飲水', unit: 'ml', aliases: ['飲水量', '飲水', '喝水', '水'], mode: 'add', emoji: '💧' },
    { key: 'sleep', label: '睡眠', unit: '小時', aliases: ['睡眠', '睡覺', '睡'], mode: 'set', emoji: '😴' },
    { key: 'exercise', label: '運動', unit: '分鐘', aliases: ['運動時間', '運動'], mode: 'add', emoji: '🏃' },
  ],

  // 預設每日目標（每個人可以用「目標 熱量 1800 蛋白 120」自己改）
  DEFAULT_GOALS: { kcal: 2000, protein: 100, carbs: 250, fat: 65, sodium: 2300, water: 2000, sleep: 7.5, exercise: 30 },
  GOAL_KEYS: [
    { key: 'kcal', label: '熱量', unit: 'kcal', aliases: ['熱量', '大卡', '卡'] },
    { key: 'protein', label: '蛋白質', unit: 'g', aliases: ['蛋白質', '蛋白'] },
    { key: 'carbs', label: '碳水', unit: 'g', aliases: ['碳水化合物', '碳水'] },
    { key: 'fat', label: '脂肪', unit: 'g', aliases: ['脂肪'] },
    { key: 'sodium', label: '鈉', unit: 'mg', aliases: ['鈉'] },
    { key: 'fiber', label: '膳食纖維', unit: 'g', aliases: ['膳食纖維', '纖維'] },
    { key: 'sugar', label: '糖', unit: 'g', aliases: ['糖'] },
    { key: 'water', label: '飲水', unit: 'ml', aliases: ['飲水', '喝水', '水'] },
    { key: 'sleep', label: '睡眠', unit: '小時', aliases: ['睡眠', '睡'] },
    { key: 'exercise', label: '運動', unit: '分鐘', aliases: ['運動'] },
    { key: 'weight', label: '目標體重', unit: 'kg', aliases: ['體重'] },
  ],

  // 圖表
  CHART_DEFAULT_DAYS: 30,
  CHART_MAX_DAYS: 365,
  CHART_FOLDER_NAME: '健康紀錄Bot圖表',
  CHART_KEEP_DAYS: 3, // 超過幾天的舊圖自動丟到垃圾桶
  // LINE 需要可直接下載的 HTTPS 圖片網址。若圖片在 LINE 顯示不出來，可改成
  // 'https://drive.google.com/uc?export=view&id={id}'
  DRIVE_IMAGE_URL: 'https://lh3.googleusercontent.com/d/{id}',
  CHART_COLORS: {
    primary: '#257de0',
    second: '#f47230',
    third: '#00b894',
    goal: '#8a8a8a',
    text: '#191919',
    muted: '#666666',
    grid: '#e6e6e6',
  },

  UNDO_DEPTH: 20,

  // 邀請碼開通
  INVITE_HOURS: 24, //                                   邀請碼有效時間
  INVITE_LENGTH: 6,
  INVITE_CHARS: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', //    去掉容易看錯的 0、O、1、I、L
  INVITE_MAX_TRIES: 5, //                                1 小時內打錯幾次就暫停 1 小時

  // 數值檢查：超出 min／max 直接拒絕（多半是打錯）；超過 warn 或變化太大先問「確定嗎？」
  LIMITS: {
    weight: { min: 20, max: 300, jump: 5, jumpDays: 7 }, // kg；和 7 天內的上一次相差超過 5 kg 要確認
    bodyFat: { min: 3, max: 70, jump: 5 }, //               %；和上一次相差超過 5 個百分點要確認
    water: { max: 5000, warn: 2000, dayMax: 10000 }, //    ml；單次、當天總量
    sleep: { max: 24, warnBelow: 2, warnAbove: 14 }, //    小時
    exercise: { max: 600, warn: 240, dayMax: 1440 }, //    分鐘；單次、當天總量
    mealKcal: { max: 5000, warn: 2000 }, //                單筆飲食（乘上份量後）的熱量
    multiplier: { min: 0.1, max: 20, warn: 5 }, //         份量倍數
    goalKcal: { min: 800, max: 6000 }, //                  目標熱量
  },

  // 「確定／取消」待確認動作的有效時間（分鐘）
  CONFIRM_MINUTES: 10,

  // 「修改」列表的編號可以用多久（分鐘），例如「刪除 2」指的是最近一次列表的第 2 筆
  EDIT_LIST_MINUTES: 30,
  // 修改列表的預設呈現方式：'card'（卡片）或 'text'（文字），每個人可以用「列表 文字」改
  EDIT_LIST_MODE: 'card',
};
