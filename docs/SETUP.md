# 從零開始設定教學

整個流程大約 30～40 分鐘，全部免費。分成 6 步：

1. 準備 Notion（integration + 三個資料庫）
2. 建立 LINE Bot（Messaging API channel）
3. 建立 Google Apps Script 專案、貼上程式
4. 填寫指令碼屬性（各種 token 和 ID）
5. 部署成網頁應用程式，把網址填回 LINE
6. 測試

---

## 1. 準備 Notion

### 1-1 建立 integration

1. 打開 <https://www.notion.so/profile/integrations>，按「New integration」
2. 名稱隨意（例如「健康紀錄 Bot」），類型選 **Internal**，Workspace 選你的
3. 建好後複製 **Internal Integration Secret**（`ntn_` 開頭），這就是 `NOTION_TOKEN`
4. Capabilities 至少勾選：Read content、Update content、Insert content

### 1-2 讓 integration 能讀寫你的資料庫

打開放著三個資料庫的那一頁 → 右上角「⋯」→「連線」（Connections）→ 選剛剛建立的 integration。
放在同一頁的三個資料庫會一起被授權。**沒做這步，API 會回「Could not find database」。**

### 1-3 取得三個資料庫的 ID

對每個資料庫：點資料庫標題旁的「⤢」用整頁打開，複製瀏覽器網址。網址長這樣：

```
https://www.notion.so/你的空間/2c1a0f3e5b7d4c9a8e6f1b2c3d4e5f60?v=....
                               └──────── 這 32 碼就是 ID ────────┘
```

直接貼整個網址也可以，程式會自動取出 ID。

### 1-4 從你的截圖看到、建議調整的地方

| 問題 | 建議 |
|---|---|
| 「飲食明細」沒有「飽和脂肪 (g)」「添加糖 (g)」欄位，所以「總飽和脂肪」「總糖」一直是 0 | 第 6 步完成後，在 Apps Script 執行 `setupAddMissingColumns` 自動補欄位，再到 Notion 把「總飽和脂肪 (g)」「總糖 (g)」這兩個 rollup 改成加總飲食明細的對應欄位 |
| 「高纖豆漿300ml」的分類是「乳製品」 | 改成「植物性飲品」（不影響程式） |

欄位名稱不用跟程式完全一樣：比對時會忽略空白和全形/半形括號。如果你改了欄位名稱，到 `src/Config.js` 修改對應的名稱即可。找不到的欄位會自動略過，不會出錯。

### 沒有資料庫的人（例如家人朋友）

可以用 `setupCreateDatabases` 自動建立三個資料庫（含關聯和加總欄位），做法見 [SHARING.md](SHARING.md)。

---

## 2. 建立 LINE Bot

1. 到 <https://developers.line.biz/console/> 用 LINE 帳號登入
2. 建立一個 Provider（名稱隨意）
3. 建立 **Messaging API** channel（現在會引導你先建立 LINE 官方帳號，照著做即可）
4. 在 channel 的 **Messaging API** 分頁：
   - 最下面「Channel access token (long-lived)」按 **Issue**，複製下來 → 這是 `LINE_CHANNEL_ACCESS_TOKEN`
   - 用上面的 QR code 把 Bot 加為好友
5. 到 [LINE Official Account Manager](https://manager.line.biz/) → 你的帳號 → 設定 → 回應設定：
   - **聊天**：關閉
   - **加入好友的歡迎訊息**：關閉（Bot 會自己回）
   - **自動回應訊息**：關閉
   - **Webhook**：開啟
6. 在 **Basic settings** 分頁最下面可以看到 **Your user ID**（`U` 開頭），等一下會用到

---

## 3. 建立 Apps Script 專案

有兩種方式，擇一：

### 方式 A：直接在網頁上貼（最簡單）

1. 打開 <https://script.google.com/> → 新專案，命名為「LINE 健康紀錄」
2. 左側「專案設定（齒輪）」→ 勾選「在編輯器中顯示 appsscript.json 資訊清單檔案」
3. 回到編輯器，把 `src/appsscript.json` 的內容貼進 `appsscript.json`
4. 依序新增指令碼檔案（「＋」→ 指令碼），名稱和內容對應 `src/` 裡的每個 `.js` 檔：
   `Config`、`Parser`、`Notion`、`Users`、`Store`、`Line`、`Commands`、`Charts`、`Main`、`Setup`
   （預設的 `程式碼.gs` 可以刪掉）

### 方式 B：用 clasp 從電腦上傳（適合放 GitHub 版控）

```powershell
npm install -g @google/clasp
```

```powershell
clasp login
```

到 <https://script.google.com/home/usersettings> 開啟「Google Apps Script API」，然後在專案資料夾執行：

```powershell
clasp create --type standalone --title "LINE 健康紀錄" --rootDir src
```

```powershell
clasp push
```

之後改了程式只要 `clasp push` 就會更新。`.clasp.json`（裡面是你的 scriptId）已經在 `.gitignore` 裡，不會被上傳到 GitHub。

---

## 4. 填寫指令碼屬性

Apps Script 左側「專案設定（齒輪）」→ 最下面「指令碼屬性」→ 新增：

| 屬性 | 值 |
|---|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | 第 2 步的 Channel access token |
| `NOTION_TOKEN` | 第 1 步的 integration secret |
| `WEBHOOK_KEY` | 自己想一串隨機英數字，例如 `k8Fq2mZx91` |
| `USERS` | 見下方 |

`USERS` 是一段 JSON，key 是 LINE User ID（第 2 步第 6 點）：

```json
{"U你的LINE_User_ID": {"name": "我", "daily": "每日健康紀錄的網址或ID", "meal": "飲食明細的網址或ID", "food": "食物庫的網址或ID"}}
```

要加家人時，在同一個 JSON 裡再加一組即可（見 [SHARING.md](SHARING.md)）。

> 這些值只存在你的 Apps Script 專案裡，不在程式碼中，所以把程式放上 GitHub 是安全的。

---

## 5. 部署並設定 Webhook

1. 編輯器右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
   - 執行身分：**我**
   - 誰可以存取：**所有人**
2. 第一次會要求授權（存取外部服務、Google Drive），按「允許」。
   如果出現「Google 尚未驗證這個應用程式」，按「進階」→「前往（不安全）」，因為這是你自己寫的程式。
3. 複製「網頁應用程式網址」（`https://script.google.com/macros/s/……/exec`）
4. 回到 LINE Developers → Messaging API 分頁 → Webhook URL 填：

   ```
   https://script.google.com/macros/s/……/exec?key=你的WEBHOOK_KEY
   ```

5. 打開「Use webhook」

> 按「Verify」時可能會顯示 302 之類的錯誤，這是 Apps Script 的轉址造成的，不影響使用，以實際傳訊息測試為準。

### 之後改程式要重新部署

「部署」→「管理部署作業」→ 鉛筆圖示 → 版本選「新版本」→ 部署。
**這樣網址不會變**；如果選「新增部署作業」會拿到新網址，就要回 LINE 重填。

---

## 6. 測試

1. 在 Apps Script 編輯器上方的函式選單選 `setupCheck` → 執行，看「執行紀錄」：
   - ✅ 代表正常，⚠️ 代表找不到欄位（該功能會略過），❌ 需要修正
2. 選 `setupAddMissingColumns` → 執行，補上飲食明細缺少的營養素欄位
3. 用手機傳給 Bot：
   - `說明`
   - `早餐 鮪魚飯糰`
   - `體重 107.1`
   - `今天`
   - `體重圖`（至少要有 2 天的體重才會畫）

也可以不用手機：修改 `Setup.js` 最上面的 `TEST_TEXT`，執行 `testMessage`，在執行紀錄看回覆內容。

### 常見問題

| 狀況 | 解法 |
|---|---|
| Bot 完全沒反應 | Webhook URL 的 `?key=` 跟 `WEBHOOK_KEY` 不一樣；或忘了開「Use webhook」；或改程式後沒有部署新版本。到 Apps Script 左側「執行作業」看有沒有 `doPost` 的紀錄和錯誤 |
| 回覆「還沒幫你開通」 | 把它回覆的 User ID 加進 `USERS` |
| 「Could not find database」 | 資料庫沒有在 Notion「連線」加入 integration，或 ID 貼錯 |
| 「xxx is not a property that exists」 | 欄位名稱對不上，執行 `setupCheck` 看哪個欄位，修改 `Config.js` |
| 圖表在 LINE 顯示不出來 | 把 `Config.js` 的 `DRIVE_IMAGE_URL` 改成 `https://drive.google.com/uc?export=view&id={id}` 再試；Google Workspace（公司/學校）帳號可能禁止「知道連結的人可檢視」，請改用個人 Gmail 帳號部署 |
| 回覆很慢 | Apps Script 冷啟動需要幾秒，加上每筆紀錄要呼叫 Notion 3～5 次，2～6 秒內回覆是正常的 |
