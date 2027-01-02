# AGENTS.md

給之後改這個專案的 AI 工具看。先讀完再動手。檔名、指令、數字都以目前程式為準。

## 1. 專案簡介與線上網址

這是「今彩539 記帳本」PWA：選號紀錄、自動對獎、花費管理。

- 線上：`https://k80734539.github.io/lottery539-pwa/`
- 部署：GitHub Pages，來源是 `main` 分支根目錄 `/`。推上 `main` 就會上線。
- 沒有建置步驟。純靜態 `index.html` + `css/style.css` + ES modules（`js/*.js`）。
- 本機預覽：在專案根目錄執行 `python3 -m http.server 8000`，再開 `http://localhost:8000`。
- 今彩539：從 1–39 開 5 個號碼；週一至週六開獎；台灣時間 20:30 截止。每組 NT$50；中 2 顆 NT$50、3 顆 NT$300、4 顆 NT$20,000、5 顆頭獎（程式裡頭獎名目 NT$800 萬）。

## 2. 使用者習慣與硬性規則（必看）

- 使用者用繁體中文（台灣口語），不會寫程式。主要在 iPhone Safari / 加到主畫面的 PWA，以及電腦瀏覽器使用。
- 說明盡量白話、簡短，少用工程術語。
- **絕對不要**在 UI 或回覆裡加入「樂透結果是隨機的」「命中率固定」這類免責警語或說教文字。使用者沒要求時，也不要為了這條去大改既有畫面。
- 只改使用者這次要求的範圍。不要順便重構、不要改無關檔案。

### 39樂合彩（見 `js/lehe.js`）

用**同一期今彩539 的 5 個開獎號碼**對獎。可選 2～10 個號碼，再勾二合／三合／四合。

| 項目 | 實際值 |
| --- | --- |
| 每注 | NT$25 |
| 二合（中 2） | NT$1,125 |
| 三合（中 3） | NT$11,250 |
| 四合（中 4） | NT$212,500 |

固定獎金；超過單期上限時官方會改均分。選號頁「三顆選號」每組 3 顆，3 顆全中就是三合（`js/three.js`：每注 NT$25、獎金 NT$11,250）。

### K3km8000 追蹤

- 資料在 `data/k3km8000_picks.json`。9800 論壇已於 **2026-12-25** 關閉，之後常常沒有新的 KM 報號。
- 某一期**沒有 KM 資料**時，殺牌畫面要**隱藏**「KM 尚未報號」那一列（`js/kill-view.js` 的 `kmKillRowHtml`：沒有 `kmReady` 就回空字串）。不要把這列加回去。
- 若討論 KM 報號：只報**號碼、命中數、差一號、±1 命中**。**不算盈虧金額**。

## 3. 每次改版必做事項

1. 只要改了 `index.html`、`css/*`、`js/*`，或新增會被 App 用到的靜態檔，**一定要更新 `sw.js` 的 `VERSION`**。目前是 `v43`，下次改成 `v44`，之後每次再加 1。
2. 新增靜態檔時，同步加進 `sw.js` 的 `FILES`。漏了的話，iPhone PWA 會一直用舊快取。
3. 只改 `AGENTS.md`、測試、或純資料檔時，不必為了這份說明去改 `VERSION`。
4. 改完前，在專案根目錄跑完 `tests/` 裡全部測試，確認通過：

```bash
node tests/logic.test.mjs
node tests/arena.test.mjs
node tests/lehe.test.mjs
node tests/sync.test.mjs
node tests/today.test.mjs
node tests/three.test.mjs
node tests/track.test.mjs
node tests/kill-view.test.mjs
```

手機畫面 E2E（需要 Playwright + Chrome；先在根目錄開靜態伺服器）：

```bash
python3 -m http.server 50065
# 另開一個終端機：
BASE=http://localhost:50065/ python3 tests/e2e.py
BASE=http://localhost:50065/ python3 tests/e2e_arena.py
node tests/make_seed.mjs > /tmp/seed.json
BASE=http://localhost:50065/ python3 tests/e2e_sync.py
```

`tests/make_seed.mjs` 是幫 `tests/e2e_sync.py` 產生假資料，本身不是斷言測試。

注意：`tests/e2e.py` 還在找舊期別 `115261`；`tests/e2e_arena.py` 還在檢查 6 個分頁、今日 12 個策略。現況是 8 個分頁、擂台 23 個策略，最新開獎期別會隨 `data/results.json` 更新。這兩支 E2E 若失敗，先對照是不是舊斷言，不要為了讓舊斷言通過而改回舊畫面。

5. **不要改動使用者沒要求的舊資料檔**，也不要破壞現有 JSON 格式。伺服器選號腳本對「已經有的日期」不會覆寫，請維持這個行為。

## 4. 檔案與模組架構

底部 8 個分頁：選號、紀錄、統計、擂台、戰績、追蹤、開獎、設定。畫面幾乎都由 `js/app.js` 畫出來。

### `js/`

| 檔案 | 做什麼 |
| --- | --- |
| `js/app.js` | 畫面、分頁、同步、殺牌標記、啟動時註冊 `sw.js` |
| `js/logic.js` | 台灣時間、今彩539 選號／對獎／統計（無畫面） |
| `js/store.js` | `localStorage`，鍵名 `lottery539pwa:v1` |
| `js/arena.js` | 擂台 23 個策略、殺牌 `killPicks` / `killAllOnDate` |
| `js/original.js` | 擂台裡「你的策略」8 個原版策略 |
| `js/lehe.js` | 39樂合彩規則、花費、對獎 |
| `js/suggest.js` | 樂合建議②（二合×2＋三合×2） |
| `js/three.js` | 三顆選號（每組 3 顆） |
| `js/track.js` | K3km8000 對獎、差 1 號、±1 |
| `js/kill-view.js` | 殺牌卡片 HTML、號碼球 class |
| `js/chart.js` | 簡單 SVG 折線圖 |
| `js/sync.js` | 跨裝置合併（逐筆、後寫入的為準） |

其他根目錄檔：`index.html`、`css/style.css`、`sw.js`、`manifest.webmanifest`、`icons/`。

### 擂台 23 個策略

`js/arena.js` 的 `ARENA` 共 23 個，每期每個策略選 **4 碼**。擂台原本三個分頁與戰績仍只列 22 個策略；第 4 個分頁「刪去法」專門看 `killrand`。

- 原本 12 個（`BASE_IDS`）：純隨機、冷熱混合、覆蓋最大化、近期熱號、遺漏回補、短期趨勢、共現配對、區間均衡、尾數分散、鄰號、加權隨機、多策略投票
- 原版 8 個（`ORIG_IDS`，名稱後面加「（原版）」）
- 後來加的 2 個（`EXTRA_IDS`）：`dropprev`「扣上期擂台高票」、`coldnear`「超冷2＋鄰號高票2」
- 刪去法 1 個（`KILL_IDS`）：`killrand`「刪去＋隨機」——先拿掉當天合併殺牌，再從剩下號碼隨機抽 4 碼

這 3 個衍生策略**不計入**重複號／殺牌票數，以免改寫舊的殺牌結果。殺牌票數只用原本策略（不含實驗與刪去法）。

### 殺牌與撞號變綠

合併清單：

- `killPicks(...)`：上期開過的號碼 ＋ 擂台 0 票 ＋（有 KM 報號時）KM 報號且被至少 3 個原本策略選到的號碼 ＋ 短期趨勢撞號。短期趨勢撞號是這三組都選到的號碼聯集：短期趨勢＋短期趨勢（原版）、短期趨勢＋共現模型（原版）、短期趨勢（原版）＋多模型票數（原版）。合併去重後放在 `.all`。畫面來源名稱是「短期趨勢撞號」。
- `killAllOnDate(...)`：某一天的合併殺牌清單。沒有當天擂台選號就回空陣列。
- `keepPicks(...)` / `keepAllOnDate(...)`：保牌。冷熱混合（原版）選到，且鄰號、區間均衡、共現模型（原版）、扣上期擂台高票至少一個也選到。
- 保牌藍底依命中率深淺：各搭配策略只用不含當天、之前已開獎的撞號命中率；一顆保牌取它當天撞到的搭配裡最高的那個命中率。顏色越深命中率越高。

號碼球規則（`js/kill-view.js` 的 `ballClassName`，樣式在 `css/style.css`）：

- 撞到殺牌：`.ball.kill`，綠底
- 保牌：`.ball.keep`，藍底；`.k1`～`.k4` 由淺到深
- 已開出且命中：維持 `.ball.hit` 黃底；若同時撞殺牌，再加綠框（`.ball.hit.kill`）；若同時是保牌，再加藍框（`.ball.hit.keep`）
- 同時殺牌又保牌：綠底＋藍框（`.ball.kill.keep`）
- 開獎球 `draw`：**不加**撞號樣式
- 套用在**擂台、選號、紀錄**（含三顆選號）

### `scripts/`

| 檔案 | 做什麼 |
| --- | --- |
| `scripts/update_results.py` | 抓官網開獎，更新 `data/results.json` |
| `scripts/arena_picks.mjs` | 鎖定下一期擂台 23 策略 → `data/arena_picks.json` |
| `scripts/today_picks.mjs` | 下一期「今日」3 組（每組 5 碼）→ `data/today_picks.json` |
| `scripts/three_picks.mjs` | 下一期三顆選號 3 組 → `data/three_picks.json` |
| `scripts/lehe_picks.mjs` | 下一期樂合建議② → `data/lehe_picks.json` |
| `scripts/fetch_k3km_picks.mjs` | 去 9800 抓 K3km8000 報號；抓不到就留舊檔 |
| `scripts/sync_k3km_picks.mjs` | 手動把報號寫進 `data/k3km8000_picks.json` |
| `scripts/arena_backtest.mjs` | 擂台歷史回測 |
| `scripts/track_9800.mjs` | 命令列對 KM 報號與開獎 |
| `scripts/lehe_research.mjs` | 樂合 walk-forward 研究 |
| `scripts/lehe_mix_search.mjs` | 二合＋三合搭配搜尋 |
| `scripts/lehe_twopair.mjs` | 兩組二合各×2 的回測 |
| `scripts/lehe_novel.mjs` | 樂合新方法研究，會寫 `data/lehe_novel_result.json` |
| `scripts/lehe_extra_year.mjs` | 用 `data/history_extra.json` 做多一年樣本外檢驗 |

選號腳本共通：只產生**下一期**、不回補過去、已存在的日期不覆寫、台灣時間 20:30 後不產生當期。

### `sw.js`

- `VERSION` 目前 `v43`。程式走快取優先；`data/` 裡會常更新的 JSON 走網路優先。
- `FILES` 目前預先快取：`index.html`、`css/style.css`、上表那些 `js/*.js`、`manifest.webmanifest`、圖示、以及 `data/history.json`、`data/results.json`、`data/k3km8000_picks.json`、`data/lehe_picks.json`。
- 網路優先的動態檔：`results.json`、`arena_picks.json`、`k3km8000_picks.json`、`lehe_picks.json`、`today_picks.json`、`three_picks.json`。

## 5. 資料檔與格式注意

| 檔案 | 用途 |
| --- | --- |
| `data/results.json` | 近期開獎（App 啟動會讀）。最新期在最前面。 |
| `data/history.json` | 較早的歷史開獎。格式是 `[期別, 日期, [五個號碼]]`，由舊到新。目前涵蓋 2022-07-12～2026-07-30。 |
| `data/history_extra.json` | 更早歷史（2020-01-01～2022-07-11），給樂合研究腳本用。App 平常不讀。 |
| `data/arena_picks.json` | 伺服器鎖定的擂台選號 |
| `data/today_picks.json` | 伺服器「今日」3 組，預設沒買 |
| `data/three_picks.json` | 伺服器三顆選號 3 組，預設沒買 |
| `data/lehe_picks.json` | 伺服器樂合建議② |
| `data/k3km8000_picks.json` | KM 每期 5 碼。`picks`：期別 → 號碼；`posts`：期別 → 發文 id |
| `data/lehe_novel_result.json` | 樂合研究輸出，不是 App 日常資料 |

### `data/results.json`

結構重點：

```json
{
  "source": "https://api.taiwanlottery.com/TLCAPIWeB/Lottery/Daily539Result",
  "updated": "2026-12-26T22:20:00+08:00",
  "latestDate": "2026-12-26",
  "draws": [
    { "issue": "115312", "date": "2026-12-26", "numbers": [7, 25, 27, 30, 34] }
  ]
}
```

更新時：

- 最新一期放在 `draws` **最前面**（日期新到舊）
- 同步改 `latestDate`（等於第一筆的 `date`）和 `updated`（台灣時間）
- 每筆要有 `issue`、`date`、`numbers`（5 個不重複、1–39、由小到大）
- 優先跑 `python scripts/update_results.py --months 2`，不要手改到格式跑掉
- 這支腳本只追加 `history.json` 最後一天之後的開獎

手機裡的選號紀錄存在 `localStorage`，不在這些 JSON 裡。使用者沒要求時，不要清、不要改格式。

## 6. GitHub Actions 自動排程

時間都是**台灣時間（UTC+8）**。五個 workflow 都在 `.github/workflows/`，也都能手動 `workflow_dispatch`。

若 repo **超過 60 天沒有手動 commit**，GitHub 可能暫停這些排程，需要到 Actions 頁面手動重新啟用。

### `update-results.yml`（更新開獎）

執行 `python scripts/update_results.py --months 2`，有變才 commit `data/results.json`。

- 週一至週六 21:00–23:50，每 10 分鐘
- 週一至週六 21:35、22:30、23:45
- 每天 08:10 補抓

### `today-picks.yml`（開獎後選下一期）

`data/results.json` 被推上來時會跑；另外週一至週六 21:00–23:45 每 15 分鐘檢查。要等當期開獎進來才選（`REQUIRE_LATEST=1`）。寫入 `data/today_picks.json`、`data/three_picks.json`。

### `arena-picks.yml`（早上／傍晚鎖定）

週一至週六 10:00、18:00。會先嘗試更新開獎，再鎖定擂台、今日 3 組、三顆選號。寫入 `data/arena_picks.json`、`data/today_picks.json`、`data/three_picks.json`（也可能更新 `data/results.json`）。

### `lehe-picks.yml`（樂合建議②）

週一至週六 10:00。寫入 `data/lehe_picks.json`。

### `k3km-picks.yml`（抓 KM 報號）

- 週日至週五 23:30
- 週一至週六 07:00、12:30、18:30

抓不到不會讓流程失敗，舊資料保留。論壇已關，之後多半抓不到新號；App「追蹤」頁仍可自己補報號。
