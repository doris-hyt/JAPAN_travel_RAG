# WanderNote

WanderNote 是一個以日本旅遊為主的靜態網站。你可以在地圖上找景點、收藏想去的地方、瀏覽每日行程，也可以向「AI 旅遊助手」詢問營業時間、交通和行程安排。

## 專案目的

旅遊資訊分散在官網、遊記和地圖上，營業時間、票價與交通資料也會變動。本專案把查到的資料整理成可追溯的旅遊收藏庫，記錄每項資訊的來源與查證狀態。網站把這些資料帶進地圖、行程和問答，讓使用者能在規劃旅行時查看出處，並知道哪些資訊還需要確認。

## 特色

- **資料可追溯**。Wiki 記錄來源、證據狀態和日期，缺少資料的欄位會標示待查證。交通時間取自 Google 地圖的路段實測紀錄。
- **問答有資料依據**。程式先檢索資料，再請模型整理回答，並檢查引用編號。資料不足時由程式直接提示。
- **收藏可以補成可查詢的資料**。網站收藏可匯出 CSV，交給 AI 依 Wiki 規則查證。資料更新後可以回到網站確認對應狀態。
- **景點與行程可分開更新**。網站支援一份景點包及多份行程包（可附封面圖）。匯入新版時可查看版本差異。
- **程式替 AI 把關**。回答後檢查店名是否在資料裡、有沒有編造的形容，漏標的出處由程式補上。
- **旅程可以留下紀念**。行程像一本手冊，先看封面再翻開；去過的地方蓋章、打星，還能寫明信片並下載。

## 概念圖

![資料集 查證、資料發佈、網站問答與收藏回流的概念圖](docs/concept.svg)

## 資料夾架構

專案分成三大區塊，都在 `專案/` 這一個資料夾裡：

| 區塊 | 位置 | 做什麼 |
| --- | --- | --- |
| 網站 | `*.html`、`assets/`、`data/`、`prompts/`、`scripts/`、`exports/` | 展示地圖、行程與問答，Node.js 腳本負責打包與驗收 |
| RAG／旅遊景點資料集 | `travel-spots-dataset/` | 收集、查證、維護景點資料（LLM Wiki），重建檢索索引的來源 |
| 圖片生成 | `圖片/` | 風格設定、生成指令、AI 生成的作品（明信片、行程封面、每日主題圖）與行程用圖 |

注意：網站的 `data/`（小寫）和 `travel-spots-dataset/` 是不同的東西。Windows 的資料夾名稱不分大小寫，所以資料集不能叫 `DATA`。重建檢索資料時，`npm run rag` 會讀 `travel-spots-dataset/wiki/`。

```text
專案/
├── README.md、AGENTS.md、CLAUDE.md、DEVELOPMENT.md
├── .claude/commands/        快捷指令
├── docs/                    使用文件、規格、期末報告、概念圖
├── *.html、assets/、data/、prompts/、scripts/、exports/   【網站】
│   ├── assets/（theme.css、img/、js/、js/pages/）
│   └── data/（plans/、samples/、rag/chunks.json）
├── travel-spots-dataset/    【RAG／旅遊景點資料集】
│   ├── CLAUDE.md、settings.yaml
│   ├── rules/、wiki/、trip-plans/、scripts/
│   └── inbox/、raw/、assets/
├── 圖片/                    【圖片生成】
│   ├── style/、prompts/、png/
│   ├── 行程圖片/            各趟行程的封面（打包行程包時會自動帶進去）
│   └── notes/               目前是空的
└── _封存/                   舊作業、舊構想、待刪檔案（不再使用）
```

## 各類檔案用途

| 檔案或資料夾 | 用途 |
| --- | --- |
| `travel-spots-dataset/CLAUDE.md`、`travel-spots-dataset/rules/`、`travel-spots-dataset/settings.yaml` | 收藏庫的操作規則、欄位格式與查證門檻 |
| `travel-spots-dataset/inbox/`、`raw/`、`assets/` | 保存剪藏、原始資料與圖片 |
| `travel-spots-dataset/wiki/`、`trip-plans/`、`scripts/` | 知識頁、行程計畫與 Python 建置腳本 |
| `*.html`、`assets/js/pages/`、`assets/theme.css` | 網站頁面入口、各頁 JavaScript 與全站樣式 |
| `assets/js/rag.js`、`chat.js`、`llm.js` | 檢索、問答流程與 Groq API 呼叫 |
| `assets/js/dataset.js`、`db.js`、`zip.js`、`store.js` | 載入內建與匯入資料、驗證 ZIP、管理瀏覽器儲存 |
| `assets/js/collect.js`、`areas.js`、`geo.js` | 收藏比對與匯出、縣市統計、地理查詢 |
| `data/plans/`、`data/samples/`、`data/rag/chunks.json` | 內建計畫、景點介紹範例與生成的檢索資料 |
| `prompts/chat.md`、`prompts/spot-card.md` | 問答與景點介紹的模型提示詞 |
| `scripts/`、`package.json`、`exports/` | Node.js 建置打包與驗收工具、指令入口、本機輸出 |
| `AGENTS.md`、`CLAUDE.md`、`DEVELOPMENT.md`、`docs/` | 專案規則、開發紀錄與使用文件 |

## 功能說明

| 頁面 | 可以做什麼 |
| --- | --- |
| 首頁、縣市景點 | 選取日本都道府縣、查看景點數與查證狀態 |
| 新增景點、景點介紹 | 填地區、類型、名稱與想法，預覽 AI 介紹，收藏景點或靈感清單 |
| 景點收藏 | 管理收藏，匯出要交給 AI 查證的 CSV |
| 旅遊行程 | 先看行程封面，翻開後查看總覽、每日時刻表、今晚住宿及地點說明 |
| 旅行足跡 | 行程裡去過的地方蓋章、打 1 到 5 顆星 |
| AI 旅遊助手 | 問景點、交通或指定日期的行程，查看出處與資料日期 |
| 明信片 | 依地區選明信片，點卡片翻面寫字，下載正面、背面或正反兩面 |
| 設定 | 設定 Groq 金鑰，匯入或管理景點包與行程包 |

網站的「已查證」表示找到對應的 Wiki 頁。個別欄位仍可能顯示待確認。

## 使用流程

### 網站使用

1. 在專案資料夾啟動本機預覽，然後開啟 [localhost:8000](http://localhost:8000/)。也可以在專案對話說「幫我開 WanderNote」。

   ```bash
   python -m http.server 8000
   ```

2. 從首頁探索景點，或直接打開旅遊行程。想使用 AI 生成介紹或回答時，到「設定」填入自己的 Groq 金鑰。沒有金鑰時仍可瀏覽及查看檢索結果。
3. 想補資料時，到「景點收藏」匯出 CSV，交給 AI 並說「幫我查證這份收藏清單，更新網站資料」。
4. AI 交付新版 ZIP 後，打開「設定 → 旅遊資料庫」匯入。使用內建資料時，依 AI 的回報重新整理網站查看更新。[網站使用教學](docs/網站使用.md)

### 資料集建置

1. 提供網頁剪藏、圖片或網站匯出的 CSV。AI 根據規則查找來源、更新 Wiki 頁、記錄證據狀態，並檢查目錄與參照。
2. 如有附近推薦，勾選想收錄的項目。需要新行程時，提供縣市、天數、月份與必去地點，確認草案後再打包。
3. AI 重建網站檢索資料，按更新內容輸出景點包或行程包，並回報 ZIP 位置、待查項目及下一步。[資料集建置教學](docs/資料集建置.md)

## 流程圖

```mermaid
flowchart TD
    subgraph 資料集["資料集建置"]
        A["網頁剪藏、圖片或收藏清單"] --> B["查證來源及交通路段"]
        B --> C["更新 Wiki、記錄證據與檢查參照"]
        C --> D["建立網站檢索資料"]
    end
    subgraph SITE["網站使用"]
        E["載入內建資料或匯入景點與行程 ZIP"]
        E --> F["瀏覽地圖、景點與行程"]
        E --> G["提出問題並檢索"]
        G --> H{"有適用資料？"}
        H -->|有| I["依檢索資料整理回答並顯示出處"]
        H -->|缺資料| J["提示資料不足"]
        F --> K["收藏景點並匯出 CSV"]
    end
    D --> E
    K --> A
```

## 使用技術

| 技術 | 用途 |
| --- | --- |
| Markdown、YAML、Python | 建置 LLM Wiki、維護資料格式、產生索引與行程 |
| HTML、CSS、原生 JavaScript ES Modules | 實作靜態網頁與互動功能 |
| BM25、中文雙字切詞、路段精確比對 | 在瀏覽器內檢索景點、交通與行程 |
| Groq API（`openai/gpt-oss-120b`） | 生成景點介紹與依據檢索資料整理回答 |
| SVG、OpenStreetMap Nominatim | 顯示都道府縣地圖及查詢收藏景點所在縣市 |
| localStorage、IndexedDB、ZIP、SHA-256 | 儲存個人設定與收藏、保存匯入資料及檢查資料包完整性 |
| Node.js | 建立檢索資料、打包與執行驗收 |

## 開發與期末報告

有 Node.js 的環境可執行以下驗收，檢查內建計畫、檢索、問答與 ZIP。

```bash
npm run check
npm run rag:test
npm run chat:test
npm run db:test
```

- [規格文件](docs/規格文件.md)
- [期末專案報告與示範流程](docs/期末專案報告.md)

