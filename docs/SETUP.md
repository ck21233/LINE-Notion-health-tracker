# 從零開始設定教學

整個流程大約 30～40 分鐘，全部免費。需要準備：一個 LINE 帳號、一個 Notion 帳號、一個 Google 帳號（建議用個人 Gmail）。

分成 7 步：

1. 準備 Notion（integration + 放資料庫的頁面）
2. 建立 LINE Bot（Messaging API channel）
3. 建立 Google Apps Script 專案、放入程式
4. 填寫指令碼屬性（各種 token）
5. 建立資料庫（順便登記你自己）
6. 部署成網頁應用程式，把網址填回 LINE
7. 測試

---

## 1. 準備 Notion

### 1-1 建立 integration

1. 打開 <https://www.notion.so/profile/integrations>，按「New integration」
2. 名稱隨意（例如「健康紀錄 Bot」），類型選 **Internal**，Workspace 選你的
3. 建好後複製 **Internal Integration Secret**（`ntn_` 開頭），這就是 `NOTION_TOKEN`
4. Capabilities 至少勾選：Read content、Update content、Insert content

### 1-2 建立放資料庫的頁面

1. 在 Notion 新增一個空白頁面，例如「健康紀錄」
2. 頁面右上角「⋯」→「連線」（Connections）→ 選剛剛建立的 integration
3. 複製這個頁面的網址，第 4 步會用到

**沒做「連線」這步，API 會回「Could not find database」。**

> 已經有自己的飲食／健康資料庫，想沿用？請看文末的[附錄：沿用現有的資料庫](#附錄沿用現有的資料庫)。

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
6. 在 **Basic settings** 分頁最下面可以看到 **Your user ID**（`U` 開頭），第 4 步會用到
7. （選填）**Messaging API** 分頁的 **Bot basic ID**（`@` 開頭），之後邀請家人朋友時會用到

---

## 3. 建立 Apps Script 專案

有兩種方式，擇一：

### 方式 A：直接在網頁上貼（最簡單）

1. 打開 <https://script.google.com/> → 新專案，命名為「LINE 健康紀錄」
2. 左側「專案設定（齒輪）」→ 勾選「在編輯器中顯示 appsscript.json 資訊清單檔案」
3. 回到編輯器，把 `src/appsscript.json` 的內容貼進 `appsscript.json`
4. 依序新增指令碼檔案（「＋」→ 指令碼），名稱和內容對應 `src/` 裡的每個 `.js` 檔：
   `Config`、`Parser`、`Notion`、`Users`、`Store`、`StoreNotion`、`Line`、`Commands`、`Edit`、`Invite`、`Account`、`Export`、`Admin`、`Charts`、`Main`、`Setup`
   （預設的 `程式碼.gs` 可以刪掉）

### 方式 B：用 clasp 從電腦上傳

需要先安裝 [Node.js](https://nodejs.org/)。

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
| `SETUP_PARENT_PAGE` | 第 1-2 步的 Notion 頁面網址（建完資料庫後可以刪掉） |
| `ADMIN_USER_IDS` | 你的 User ID（第 2 步第 6 點，`U` 開頭）。第 5 步會用它登記你自己；列在這裡的人永遠是管理員 |
| `DATA_OWNER_NAME` | 你的名字。Bot 會用它稱呼你，邀請別人時也會告訴對方資料存在誰的 Notion |

> 這些值只存在你的 Apps Script 專案裡，不在程式碼中，所以程式碼可以公開放在 GitHub。

---

## 5. 建立資料庫（順便登記你自己）

### 5-1 自動建立三個資料庫

1. 在 Apps Script 編輯器上方的函式選單選 `setupCreateDatabases` → 按「執行」
2. 第一次執行會要求授權（存取外部服務、Google Drive），按「允許」。
   如果出現「Google 尚未驗證這個應用程式」，按「進階」→「前往（不安全）」。這是你自己的專案，不是第三方程式
3. 完成後，第 1-2 步的 Notion 頁面裡會多出三個資料庫：
   - **食物庫**：常吃的食物和營養值，Bot 找不到的新食物會自動存進來
   - **每日健康紀錄**：每天一頁，記錄體重、喝水、睡眠、運動，並自動加總當天的營養素
   - **飲食明細**：每吃一樣東西一筆，關聯到當天的每日紀錄
4. 因為第 4 步填了 `ADMIN_USER_IDS`，執行紀錄會顯示「已經把 U… 登記成管理員」，**不用手動貼任何設定**。
   （背後是新增了一個指令碼屬性 `user:<你的 User ID>`，裡面記著你的三個資料庫）

完成後可以刪掉 `SETUP_PARENT_PAGE`。要讓家人朋友一起用，請看 [SHARING.md](SHARING.md)（用邀請碼，對方不用碰任何設定）。

> 舊版教學用的是一個 `USERS` 屬性（所有人寫在同一段 JSON）。照舊方式填也可以，Bot 第一次收到訊息時會自動拆成一人一筆，原本的內容改名成 `USERS_BACKUP_<日期>` 保留，第一個人會成為管理員。

### 5-2 檢查設定

函式選單選 `setupCheck` → 執行，看「執行紀錄」：

- ✅ 代表正常
- ⚠️ 代表找不到某個欄位，相關功能會自動略過
- ❌ 需要修正（訊息裡會說明原因）

---

## 6. 部署並設定 Webhook

1. 編輯器右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
   - 執行身分：**我**
   - 誰可以存取：**所有人**
2. 複製「網頁應用程式網址」（`https://script.google.com/macros/s/……/exec`）
3. 回到 LINE Developers → Messaging API 分頁 → Webhook URL 填：

   ```
   https://script.google.com/macros/s/……/exec?key=你的WEBHOOK_KEY
   ```

4. 打開「Use webhook」

> 按「Verify」時可能會顯示 302 之類的錯誤，這是 Apps Script 的轉址造成的，不影響使用，以實際傳訊息測試為準。
>
> **不要把含 `?key=` 的 Webhook 網址公開**，它是擋掉偽造請求的密碼。

### 之後改程式要重新部署

「部署」→「管理部署作業」→ 鉛筆圖示 → 版本選「新版本」→ 部署。
**這樣網址不會變**；如果選「新增部署作業」會拿到新網址，就要回 LINE 重填。

---

## 7. 測試

用手機依序傳給 Bot：

| 傳送 | 預期結果 |
|---|---|
| `說明` | 列出所有指令 |
| `早餐 茶葉蛋 70/6/5/1` | 記錄一筆早餐，並把「茶葉蛋」存進食物庫 |
| `午餐 茶葉蛋 x2` | 從食物庫帶入營養值，份量 ×2 |
| `體重 65.5` | 記到今天的每日健康紀錄 |
| `今天` | 今日小結與目標進度 |
| `撤銷` | 刪除上一筆 |
| `修改` | 列出今天的紀錄，每一筆都能刪除、改份量／餐別／日期 |
| `體重圖` | 至少要有 2 天的體重才會畫圖 |
| `匯出` | 選擇項目後拿到 CSV 下載連結 |

也可以不用手機：修改 `Setup.js` 最上面的 `TEST_TEXT`，執行 `testMessage`，在執行紀錄看回覆內容。

### 常見問題

| 狀況 | 解法 |
|---|---|
| Bot 完全沒反應 | Webhook URL 的 `?key=` 跟 `WEBHOOK_KEY` 不一樣；或忘了開「Use webhook」；或改程式後沒有部署新版本。到 Apps Script 左側「執行作業」看有沒有 `doPost` 的紀錄和錯誤 |
| 回覆「請輸入管理員給你的邀請碼」 | 你還沒登記。傳 `我的id` 確認 User ID 和 `ADMIN_USER_IDS` 填的一樣，再執行一次 `setupCreateDatabases`；或照 [SHARING.md 的手動登記](SHARING.md#手動登記進階) |
| 傳 `說明` 沒看到「👑 管理員指令」 | 你不是管理員：把你的 User ID 加進 `ADMIN_USER_IDS` |
| 「Could not find database」 | Notion 頁面沒有在「連線」加入 integration，或 ID 貼錯 |
| 「xxx is not a property that exists」 | 欄位名稱對不上，執行 `setupCheck` 看是哪個欄位，修改 `Config.js` |
| `user:… 不是正確的 JSON`、`USERS 不是正確的 JSON` | 通常是少了或多了逗號、引號用到全形 `“ ”`，貼到 <https://jsonlint.com/> 檢查 |
| 圖表在 LINE 顯示不出來 | 把 `Config.js` 的 `DRIVE_IMAGE_URL` 改成 `https://drive.google.com/uc?export=view&id={id}` 再試；Google Workspace（公司／學校）帳號可能禁止「知道連結的人可檢視」，請改用個人 Gmail 帳號部署 |
| 回覆很慢 | Apps Script 冷啟動需要幾秒，加上每筆紀錄要呼叫 Notion 3～5 次，2～6 秒內回覆是正常的 |

---

## 附錄：沿用現有的資料庫

如果你已經有自己的資料庫，可以跳過第 5-1 步，新增指令碼屬性 `user:<你的 User ID>`，值是：

```json
{"name": "你的名字", "role": "admin", "status": "active", "daily": "每日健康紀錄的網址", "meal": "飲食明細的網址", "food": "食物庫的網址"}
```

### 取得資料庫網址

對每個資料庫：點資料庫標題旁的「⤢」用整頁打開，複製瀏覽器網址。網址裡 `?v=` 前面的 32 碼就是 ID，直接貼整個網址也可以，程式會自動取出 ID。
記得資料庫所在的頁面要在「⋯ → 連線」加入 integration。

### 需要的欄位

標題欄位叫什麼都可以，程式會自動找。其他欄位名稱比對時會忽略空白和全形／半形括號，例如「重量(g)」和「重量 (g)」視為相同。
名稱不一樣的話，到 `src/Config.js` 修改對應的名稱即可；找不到的欄位會自動略過，不會出錯。

**每日健康紀錄**

| 欄位 | 類型 | 必要 |
|---|---|---|
| （標題，例如 Title） | 標題 | ✅ 程式會填 `261208` 這種日期格式 |
| 日期 | 日期 | ✅ |
| 體重、體脂、飲水量、睡眠時間、運動時間 | 數字 | 用到才需要 |
| 備註 | 文字 | 選填 |
| 當日飲食 | 關聯（對應飲食明細的「每日記錄」） | 選填，Notion 裡加總用 |
| 總熱量、總蛋白質 (g)… | 彙整（加總當日飲食的對應欄位） | 選填，Bot 的小結會自己計算 |

**飲食明細**

| 欄位 | 類型 | 必要 |
|---|---|---|
| （標題，例如 吃了啥?） | 標題 | ✅ |
| 日期 | 日期 | ✅ |
| 餐別 | 選擇 | 建議 |
| 每日記錄 | 關聯 → 每日健康紀錄 | 建議 |
| 估算方式 | 選擇（食物庫／手動輸入） | 選填 |
| 熱量 (kcal)、蛋白質 (g)、脂肪 (g)、碳水 (g)、鈉 (mg)、膳食纖維 (g)、糖 (g)、飽和脂肪 (g)、添加糖 (g)、鎂 (mg)、鐵 (mg) | 數字 | 至少要有熱量 |
| 備註 | 文字 | 選填 |

**食物庫**

| 欄位 | 類型 | 必要 |
|---|---|---|
| （標題，例如 食物名稱） | 標題 | ✅ |
| 營養素欄位（同飲食明細） | 數字 | 至少要有熱量 |
| 分類、品牌、重量(g)、資料來源 | 任意 | 選填，程式不會用到 |

缺少營養素欄位時，登記好之後執行 `setupAddMissingColumns`，會自動在飲食明細和食物庫補上。
之後如果「每日健康紀錄」有對應的加總欄位（例如總飽和脂肪），記得到 Notion 確認它加總的是飲食明細的正確欄位。
