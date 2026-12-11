# LINE 健康紀錄 Bot

在 LINE 傳一句話，就把飲食、體重、喝水、睡眠、運動記到 Notion，還能直接在 LINE 看圖表。
用 Google Apps Script 部署，不用架伺服器，全部免費。

## 示範影片

[![LINE 健康紀錄 Bot 示範影片](https://img.youtube.com/vi/ofDqpRgLi28/hqdefault.jpg)](https://youtu.be/ofDqpRgLi28)

▶️ [在 YouTube 觀看示範影片](https://youtu.be/ofDqpRgLi28)

```
你在 LINE 傳訊息 ──► LINE 平台 ──► Google Apps Script（webhook）──► Notion API
                                        │                              ├─ 食物庫：查營養值，新食物自動存入
                                        │                              ├─ 飲食明細：新增一筆並關聯到當天
                                        │                              └─ 每日健康紀錄：找或建立當天頁面
                                        └─► Charts 服務畫圖 ─► Google Drive ─► 回傳圖片給 LINE
```

## 功能

| 你傳 | Bot 做的事 |
|---|---|
| `早餐 鮪魚飯糰` | 從食物庫複製營養值到飲食明細，關聯到今天 |
| `午餐 雞胸肉 x2`（`×2`、`2份`、`半份`） | 份量倍數 |
| `點心 大腸包小腸 550/17/30/58` | 熱量/蛋白質/脂肪/碳水（可再接 `/鈉/纖維/糖`），新食物自動存進食物庫 |
| `點心 大腸包小腸 熱量550 蛋白17 脂肪30 碳水58 鈉950` | 關鍵字格式，順序不拘，可以只填部分（沒填熱量會用 4/9/4 估算） |
| `鮪魚飯糰` | 沒寫餐別 → 跳出餐別按鈕（依時間把最可能的餐別排第一個） |
| 多行訊息 | 一行一筆；沒寫餐別的行沿用上一行 |
| `體重 65.5`、`體脂 25` | 記錄並顯示和上次的差距、離目標體重多遠 |
| `水 500`、`運動 30` | 累加到今天的總量（`水 =2000` 直接設定） |
| `睡 7.5` | 記錄睡眠時數 |
| `昨天 晚餐 滷肉飯`、`12/9 體重 65`、`前天 水 =2000` | 補登：前面加日期（`昨天`、`前天`、`大前天`、`12/9`、`2026/12/9`），最多 31 天內；多行訊息會沿用上一行的日期 |
| `今天`／`昨天`／`12/9` | 小結：各營養素目標進度條、各餐內容、身體數據、還能吃多少 |
| `撤銷` | 刪除上一筆（飲食、身體數據、備註、新增的食物都可以），可連續撤銷 |
| `修改`、`修改 昨天`、`修改 12/9` | 列出那天的紀錄（卡片或文字模式，`列表 文字`／`列表 卡片` 改預設），每一筆都能按按鈕刪除、改份量、改餐別、改日期 |
| `刪除 2`、`改 2 x1.5`、`改 2 晚餐`、`改 2 昨天` | 直接用編號修改；編號是最近一次小結或修改列表的編號（30 分鐘內有效），改錯可以 `撤銷` |
| `清除 體重`、`昨天 清除 睡眠` | 把那天的某一項身體數據清空（不是設成 0） |
| `目標`、`目標 熱量 1800 蛋白 120 水 2500 體重 90` | 查看／設定每日目標 |
| `查 雞胸` | 搜尋食物庫 |
| `新增食物 茶葉蛋 70/6/5/1` | 只存進食物庫，不記錄 |
| `備註 今天聚餐` | 寫進當天的備註 |
| `圖表`、`體重圖`、`熱量圖`、`營養圖`、`生活圖` | 回傳 PNG 圖表，預設 30 天，可加天數：`體重圖 90` |
| `說明` | 顯示所有指令 |
| `邀請 媽媽`、`邀請 媽媽 共用食物庫` | （管理員）產生 24 小時有效的邀請碼，對方加好友後輸入邀請碼、同意後自動建好他的資料庫，見 [SHARING.md](docs/SHARING.md) |

- 凌晨 4 點前記錄的算前一天（`Config.js` 的 `DAY_START_HOUR` 可改）
- 明顯打錯的數字會被擋下（例如體重 650），可疑的會先問「確定嗎？」（例如體重兩天差 9 kg、一次喝 2500 ml）；範圍在 `Config.js` 的 `LIMITS` 可改
- 只用 reply 回覆，不主動推播，不會用到 LINE 每月免費則數
- 營養值是「複製」到飲食明細，之後修改食物庫不會改到過去的紀錄

### 圖表

全部用 Apps Script 內建的 [Charts 服務](https://developers.google.com/apps-script/reference/charts) 畫，純程式繪圖、不需要 AI：

- **體重圖**：體重折線＋目標體重虛線；有 2 天以上體脂資料時，另外畫一張體脂圖（兩者單位不同，不擠在同一張雙軸圖）
- **熱量圖**：每日熱量折線＋目標虛線，附平均和超標天數
- **營養圖**：每日蛋白質／碳水／脂肪的熱量來源堆疊長條，附平均克數和比例
- **生活圖**：喝水、睡眠、運動各一張長條圖，附平均和達標天數

## 專案結構

```
src/                 ← 上傳到 Apps Script 的程式（clasp 的 rootDir）
  appsscript.json    時區、網頁應用程式設定
  Config.js          欄位名稱、餐別、預設目標、圖表設定（要客製化改這裡）
  Main.js            webhook 進入點 doPost
  Parser.js          把訊息解析成指令（純函式，可單元測試）
  Commands.js        各指令的處理邏輯
  Edit.js            修改與刪除：紀錄列表（Flex 卡片／文字）、按鈕（postback）處理
  Invite.js          邀請碼開通：產生邀請碼、未開通者的對話、同意後建立資料庫
  Store.js           存取層介面（getStore_）與日期工具，指令邏輯只透過它讀寫資料
  StoreNotion.js     存取層的 Notion 實作：每日紀錄／飲食明細／食物庫
  Notion.js          Notion API 工具（依欄位型別自動組值、不存在的欄位自動略過）
  Line.js            LINE 回覆、Quick Reply、載入動畫
  Charts.js          畫圖並存到 Google Drive
  Users.js           多使用者設定、目標、撤銷紀錄
  Setup.js           setupCheck／setupAddMissingColumns／setupCreateDatabases／testMessage
tests/               Node 測試（模擬 Notion、LINE 和 Apps Script 環境）
docs/SETUP.md        從零開始設定教學
docs/SHARING.md      分享給家人朋友
```

## 開始使用

照 [docs/SETUP.md](docs/SETUP.md) 一步一步做。要分享給家人朋友請看 [docs/SHARING.md](docs/SHARING.md)。

## 開發

```powershell
npm test
```

測試用 Node 內建的測試工具，不需要安裝任何套件（需要 Node 22 以上）。測試會在假的 Notion／LINE 環境裡跑真正的 `src/` 程式。

用 [clasp](https://github.com/google/clasp) 同步到 Apps Script：

```powershell
npm run push
```

## 安全性

- 所有 token、資料庫 ID、使用者名單都放在 Apps Script 的「指令碼屬性」，不在程式碼裡，可以安心放上公開的 GitHub
- `.clasp.json`（含 scriptId）已加入 `.gitignore`
- Apps Script 讀不到 HTTP header，無法驗證 LINE 簽章，因此用 Webhook 網址上的 `?key=` 加上已開通名單（`user:<ID>`）保護
- 邀請碼 24 小時過期、只能用一次，同一個 LINE 帳號 1 小時內打錯 5 次就暫停 1 小時；陌生人加好友不會收到自己的 User ID
