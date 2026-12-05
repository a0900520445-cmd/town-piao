# 鄉鎮市長選舉即時開票系統

參考中選會選舉資料庫的版面與資訊架構，提供「即時開票報導」與「開票管理後台」兩部分。
技術：Node.js、Express、EJS、WebSocket（ws）、Supabase（PostgreSQL ＋ Storage），可直接部署在 Render。

## 功能

**前台（任何人都可瀏覽）**

| 頁面 | 說明 |
| --- | --- |
| 即時開票 `/` | 各候選人得票數、得票率、名次；數字即時滾動、名次變動時列表會平滑換位；當選章；開票進度、投票統計、最新開出的投開票所；得票率走勢圖（滑過可看各時間點）；可切換「依得票數／依號次」排序 |
| 各里開票明細 `/villages` | 依里彙整，點開可看各投開票所；領先者以政黨色標示；支援搜尋 |
| 候選人 `/candidates/:id` | 個人資料、目前得票與名次、各里得票長條圖 |
| 最新公告 `/news` | 公告列表（重要／置頂） |
| 資料說明 `/about` | 說明得票率、投票率計算方式與更新機制 |
| 跑馬燈 | 每一頁頁首，滾動顯示公告與最新完成開票的投開票所 |

連線中斷時會自動重連（指數退避），期間改用每 10 秒輪詢，所以不會因為網路閃斷而停止更新。

**後台 `/admin`**

| 模組 | 說明 |
| --- | --- |
| 總覽 | 選舉狀態、進度、投票率、線上觀看人數、即時得票；開始／結束／重新開啟開票；「確定當選」提示 |
| 開票作業 | 各投開票所輸入得票數與無效票；即時計算有效票、投票數、投票率並檢查是否超過選舉人數；Enter 換欄、Ctrl+Enter 送出、完成後自動跳下一所；暫存／完成／退回；樂觀鎖避免兩人同時改同一所互相覆蓋 |
| 候選人 | 新增、編輯、刪除、上傳照片（存到 Supabase Storage）、宣布／撤銷當選 |
| 投開票所 | 新增、編輯、刪除、從 Excel 貼上批次匯入、同步總選舉人數 |
| 公告 | 一般／重要、置頂、草稿 |
| 選舉設定 | 可建立多個選舉並切換「目前選舉」 |
| 管理員帳號 | 三種角色、停用、重設密碼 |
| 操作紀錄 | 所有寫入操作都有紀錄（誰、何時、做了什麼、來源 IP），可篩選 |
| 匯出與工具 | 匯出 CSV（Excel 可直接開）、模擬開票、重設開票資料、建立示範選舉 |

### 計算規則

- 只有狀態為「已完成」的投開票所才會列入公布數字；「暫存」的票數不會外流。
- 得票率 ＝ 得票數 ÷ 有效票總數。
- 投票率 ＝ 已開票所的（有效票＋無效票）÷ 已開票所的選舉人數。
- 「確定當選」提示：第一名領先票差 大於 所有未開票所的選舉人數總和，代表後面的人不可能追過。這只是提示，**前台的「當選」章必須由人員在選舉結束後手動宣布**。

### 角色權限

| 操作 | 開票人員 | 資料管理員 | 超級管理員 |
| --- | :-: | :-: | :-: |
| 輸入開票結果 | ✓ | ✓ | ✓ |
| 檢視總覽 | ✓ | ✓ | ✓ |
| 開始／結束開票 |  | ✓ | ✓ |
| 候選人、投開票所、公告 |  | ✓ | ✓ |
| 宣布當選、匯出報表、操作紀錄 |  | ✓ | ✓ |
| 重新開啟已結束的選舉、選舉設定、帳號管理、模擬／重設 |  |  | ✓ |

## 專案結構

```
├─ src/
│  ├─ server.js              啟動：建立 HTTP、WebSocket、定時比對資料版本
│  ├─ app.js                 Express 設定（安全標頭、CSP、靜態檔、路由）
│  ├─ config.js  db.js       環境變數、Supabase 連線與分頁讀取
│  ├─ realtime.js            WebSocket 推播（心跳、廣播）
│  ├─ validators.js          所有輸入驗證（zod），錯誤訊息為繁體中文
│  ├─ middleware/            登入驗證與角色、錯誤處理
│  ├─ services/
│  │  ├─ results.js          ★ 開票結果計算（純函式 compute ＋ 3 秒快取）
│  │  ├─ publisher.js        資料異動後：重算 → 記錄走勢 → 推播
│  │  ├─ snapshots.js        走勢圖快照
│  │  ├─ simulate.js demo.js 模擬開票、示範資料
│  │  └─ audit.js bootstrap.js elections.js
│  └─ routes/
│     ├─ public.js api.js    前台頁面與公開 API
│     └─ admin/              登入、頁面、各管理模組的 API
├─ views/                    EJS 樣板（前台、partials、後台）
├─ public/                   css、js（前台 ＋ js/admin）、img
├─ supabase/schema.sql       資料庫結構（可重複執行）
├─ scripts/                  seed-demo.js、simulate.js
├─ test/                     記憶體資料庫替身、端對端測試、本機預覽
└─ render.yaml               Render Blueprint
```

## 部署步驟

### 1. 建立 Supabase 專案

1. 到 [supabase.com](https://supabase.com) 建立專案。
2. **SQL Editor** → 貼上 `supabase/schema.sql` 全部內容 → Run。
3. **Project Settings → API** 複製：
   - `Project URL` → `SUPABASE_URL`
   - `service_role` 金鑰 → `SUPABASE_SERVICE_KEY`（**只能放在伺服器，不可公開**）

資料表都已啟用 RLS 且不建立任何 policy，所有資料只經由本伺服器存取，即使 `anon` 金鑰外洩也讀不到資料。

### 2. 本機執行

```bash
npm install
cp .env.example .env      # 填入 Supabase 金鑰、JWT_SECRET、ADMIN_PASSWORD
npm run dev               # http://localhost:3000
npm run seed:demo         # （選用）建立虛構的示範選舉
```

第一次啟動且資料庫沒有任何管理員時，會用 `ADMIN_USERNAME`／`ADMIN_PASSWORD` 建立超級管理員。登入後請到「我的帳號」改成自己的密碼。

**不接 Supabase 先看畫面**：`npm run preview`，開 http://localhost:3100 （後台 `preview` / `preview-pass-1`，資料只在記憶體中）。

### 3. 部署到 Render

1. 把專案推上 GitHub。
2. Render：**New → Blueprint**，選此 repo（會讀取 `render.yaml`）；或手動建立 Web Service：
   - Build Command：`npm ci --omit=dev`
   - Start Command：`npm start`
   - Health Check Path：`/healthz`
3. Environment 填入 `SUPABASE_URL`、`SUPABASE_SERVICE_KEY`、`JWT_SECRET`（32 字元以上隨機字串）、`ADMIN_PASSWORD`。
4. 部署完成後開啟網址即可；WebSocket 在 Render 上不需額外設定。

**開票當天請務必使用付費方案（Starter 以上）。** 免費方案閒置 15 分鐘會休眠，喚醒要等數十秒，且連線可能被中斷。本系統是單一實例、WebSocket 連線保存在記憶體中，**不要把實例數調成 2 以上**（否則不同實例的觀眾收不到後台在另一個實例做的更新）。需要橫向擴充時，請把廣播改接 Redis Pub/Sub。

## 開票夜作業流程

1. **前一週**：「選舉設定」建立選舉並設為目前選舉 → 「投開票所」批次匯入 → 「候選人」建立並上傳照片 → 建立開票人員帳號 → 用「匯出與工具」的模擬功能演練，演練後按「清除開票資料」。
2. **投票結束**：資料管理員在「總覽」按「開始開票」。
3. **開票中**：各開票人員在「開票作業」輸入；每個投開票所唱票核對完成後按「確認開票完成」，前台才會跳出數字。
4. **全部完成**：「總覽」按「結束開票」（開票結果即鎖定）→ 「候選人」對當選人按「宣布當選」。
5. **事後**：「匯出與工具」下載彙總與明細 CSV；「操作紀錄」可稽核所有操作。

## 即時推播機制

- 瀏覽器連到 `/ws`；連上即收到目前結果，之後每次資料變動收到：`{"type":"results","payload":{…}}`。
- 後台任何寫入都會呼叫 `publisher.publish()`：重算 → 記錄走勢快照 → 廣播。
- 伺服器每 `POLL_INTERVAL_MS`（預設 20 秒）比對一次資料版本，所以直接在 Supabase 後台、或用 `npm run simulate` 改資料，也會在下一個週期推播出去。
- 每 25 秒心跳，避免代理伺服器切斷閒置連線。

## 公開 API

| 路徑 | 說明 |
| --- | --- |
| `GET /api/results` | 目前結果（與 WebSocket 推播內容相同） |
| `GET /api/villages` | 各里彙整與各投開票所明細 |
| `GET /api/trend` | 走勢快照 |
| `GET /api/candidates/:id` | 候選人資料 |
| `GET /healthz` | 健康檢查 |

## 安全設計

- 密碼以 bcrypt 雜湊；登入憑證為 httpOnly、SameSite=Strict 的 JWT Cookie；改密碼、停用、變更角色會使舊憑證立即失效。
- 登入失敗 5 次鎖定 15 分鐘，並有 IP 速率限制；「帳號不存在」與「密碼錯誤」回應一致且耗時相近。
- 後台 API 逐一檢查角色，寫入請求檢查 `Origin`。
- Helmet ＋ 嚴格 CSP（不允許內嵌腳本）；前端所有動態文字都經跳脫。
- 所有輸入以 zod 驗證；上傳限制為 2 MB 的 JPG／PNG／WebP。
- 已有票數的候選人不可刪除、號次不可更動；已結束的選舉鎖定。

## 測試

```bash
npm test
```

使用記憶體內的 Supabase 替身啟動完整伺服器，涵蓋登入與權限、開票計算、WebSocket 推播、樂觀鎖、角色限制、匯入匯出、重設等 98 項檢查，不需要網路與資料庫。

## 疑難排解

| 現象 | 處理 |
| --- | --- |
| 啟動時顯示缺少環境變數 | 依 `.env.example` 補齊 |
| 登入不了 | 確認 `ADMIN_PASSWORD` 至少 8 碼且資料庫 `admins` 為空時才會自動建立；已有帳號請由超級管理員重設 |
| 前台右上角顯示「連線中斷」 | 正常會自動重連；持續中斷請檢查 Render 是否為休眠狀態 |
| 照片上傳失敗 | 確認 Supabase Storage 有 `candidate-photos` bucket 且為 Public |
| 在 Supabase 後台改資料，前台過一陣子才更新 | 預期行為，會在 `POLL_INTERVAL_MS` 內推播；可調小此數值 |
