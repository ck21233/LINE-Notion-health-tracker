# 分享給家人朋友

這個 Bot 支援多人使用：每個人用自己的 LINE 帳號，資料寫進各自的三個 Notion 資料庫，目標設定和撤銷紀錄也是分開的。
LINE 的回覆訊息不計費，Notion API 和 Apps Script 也免費，所以多幾個人用不會多花錢。

有三種分享方式：

| 方式 | 適合 | 對方要做的事 | 誰看得到資料 |
|---|---|---|---|
| **A. 共用你的 Bot，資料放你的 Notion** | 不熟電腦的家人 | 加 Bot 好友，把 ID 傳給你 | 你和對方 |
| **B. 共用你的 Bot，資料放對方的 Notion** | 有自己 Notion 的朋友 | 加好友、建 integration、把 token 給你 | 對方；你保管他的 token，技術上也能存取 |
| **C. 對方自己部署一份** | 會照教學操作的朋友 | 從 GitHub 下載，照 [SETUP.md](SETUP.md) 做一遍 | 只有對方 |

## A. 共用你的 Bot，資料放在你的 Notion

1. 請對方用 LINE 加你的 Bot 好友，Bot 會回覆他的 User ID（`U` 開頭），請他傳給你
2. 在你的 Notion 新增一個頁面，例如「媽媽的健康紀錄」，並在「⋯ → 連線」加入你的 integration
3. Apps Script → 專案設定 → 指令碼屬性，新增 `SETUP_PARENT_PAGE` = 這個頁面的網址
4. 編輯器選 `setupCreateDatabases` → 執行。執行紀錄會印出一段 JSON，例如：

   ```json
   {
     "U對方的LINE_User_ID": {
       "name": "（名字）",
       "daily": "....",
       "meal": "....",
       "food": "...."
     }
   }
   ```

5. 把這段合併進 `USERS`（注意 JSON 的逗號），把 key 換成對方的 User ID，`name` 填名字：

   ```json
   {
     "U你的ID": {"name": "我", "daily": "...", "meal": "...", "food": "..."},
     "U媽媽的ID": {"name": "媽媽", "daily": "...", "meal": "...", "food": "..."}
   }
   ```

6. 刪掉 `SETUP_PARENT_PAGE`。對方傳「說明」就可以開始用了
7. 想讓對方也能在 Notion 看自己的資料：把那個頁面「分享」給對方的 Notion 帳號

> 想讓全家共用同一個「食物庫」？把每個人的 `food` 都填同一個食物庫 ID 即可。

## B. 共用你的 Bot，資料放對方自己的 Notion

1. 對方照 [SETUP.md 第 1 步](SETUP.md#1-準備-notion) 在**他自己的** Notion 建 integration，並把 token 給你
2. 如果對方還沒有資料庫：
   - 請他建一個空白頁面並加入他的 integration，把頁面網址給你
   - 你暫時新增指令碼屬性 `SETUP_PARENT_PAGE`（他的頁面網址）和 `SETUP_NOTION_TOKEN`（他的 token），執行 `setupCreateDatabases`
3. 在 `USERS` 裡幫他加一組，並多填 `notionToken`：

   ```json
   "U朋友的ID": {"name": "阿明", "daily": "...", "meal": "...", "food": "...", "notionToken": "ntn_他的token"}
   ```

4. 刪掉 `SETUP_PARENT_PAGE`、`SETUP_NOTION_TOKEN`

## C. 對方自己部署一份

把 GitHub 網址給對方，照 [SETUP.md](SETUP.md) 從頭做。好處是完全獨立，壞處是對方要自己申請 LINE channel 和處理部署。

## 安全提醒

- 只有寫在 `USERS` 裡的人能讀寫 Notion；陌生人加 Bot 好友只會收到「尚未開通」和他自己的 ID
- Apps Script 無法驗證 LINE 的簽章，所以改用 Webhook 網址上的 `?key=` 擋掉偽造的請求。**不要把含 key 的 Webhook 網址貼到公開的地方**
- 圖表圖片存在你的 Google Drive，設定成「知道連結的人可檢視」（LINE 才抓得到），網址是隨機的，3 天後自動刪除
- 要移除某人：從 `USERS` 刪掉他那一組即可
