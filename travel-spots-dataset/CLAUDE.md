# 旅遊景點 LLM Wiki — CLAUDE.md

這份是**目錄**：只放目的、資料夾、命名與硬規則。細節在 `rules/`，數字與固定列表在 `settings.yaml`。
每次進入這個資料夾工作，先讀本文件、`wiki/index.md`、`wiki/log.md` 最後幾筆，再依下面的對照表讀要用的規則檔。

靈感來源：Karpathy 的 LLM Wiki 模式。wiki 是持續累積的產物：來源只需「編入」一次，知識被整理、互相連結並保持更新。

## 1. 目標

1. **收藏**：把使用者提供的景點整理成結構化頁面。
2. **推薦**：每處理完一個景點，推薦五類各 3 個（景點、美食、咖啡廳甜點、購物、活動；娛樂為選用），有 Google 地圖實測時間為證，使用者勾選後才收進 wiki。
3. **交通與住宿**：使用者只提供景點；車站、路段、住宿地區由 Claude 查，彼此用 `id` 串起來。
4. **查詢**：回答 wiki 裡已有的資訊。
5. **教學簡報**：只用 wiki 的內容產生 HTML 簡報。
6. **網頁化與 RAG**：之後會做網頁與聊天機器人，所有 frontmatter 格式固定、機器可讀。

**行程**：整合規劃行程已於 2026-11-22 啟用（`rules/workflows/trip.md`），行程頁放在 `wiki/trips/`。

使用者只負責提供來源、勾選與提問，**不審核頁面**（2026-11-18 起）；`status` 由 Claude 依證據決定（`rules/evidence.md`）；wiki 由 Claude 撰寫與維護。作業「至少 ingest 5 篇」只計 `provided_by: user` 的來源。

## 2. 資料夾

```
./
├── CLAUDE.md          # 本文件（目錄）
├── settings.yaml      # 所有數字、門檻、固定列表（唯一一份）
├── rules/             # 規則細節
│   ├── pages.md       # 每種頁面的欄位與內文格式
│   ├── evidence.md    # 查證、證據狀態、「已確認」的定義
│   ├── transport.md   # 交通與住宿怎麼查、怎麼記
│   ├── workflows/     # ingest、recommend、lint、slides、loop、trip
│   └── archive/       # 暫緩的規則（目前沒有）
├── raw/               # 原始來源（唯讀）
├── inbox/             # 使用者放入的網頁剪藏全文（唯讀）
├── assets/            # 圖片（唯讀）
├── slides/            # 教學簡報
├── scripts/           # 產生與檢查腳本
├── workflow.md        # loop 設計的反思紀錄
└── wiki/              # Claude 維護
    ├── index.md       # 目錄（腳本產生）
    ├── log.md         # 操作紀錄（只追加）
    ├── 待查證清單.md   # 腳本產生
    ├── sources/  concepts/
    ├── 交通/車站/  交通/路段/
    ├── 住宿/
    └── <國家>/<區域>/  # 區域頁、景點、餐廳/、咖啡廳甜點/、活動/
```

## 3. 硬規則

1. `raw/`、`inbox/`、`assets/` 唯讀：不修改、移動、改名、刪除。
2. 不捏造：不確定填 `null` 並標註，描述加「（待查證）」；推論寫「依…判斷」；沒有來源的建議標「整理」。
3. 每個事實要能回到 `sources` 裡的來源頁；來源衝突時並列，不擅自取捨。
4. 交通時間只來自 Google 地圖實測，只存在路段頁；其他頁面要顯示時間由腳本帶入。
5. 頁面之間用 `id` 串連，`id` 建立後永不更改。
6. 數字與固定列表只寫在 `settings.yaml`，規則檔與腳本都引用它。
7. 生成的檔案（`wiki/index.md`、`wiki/待查證清單.md`、區域頁清單、各頁「附近景點與交通」）不手改，改了重跑腳本。
8. 推薦一律先列清單，使用者勾選後才建頁。
9. 除非使用者明確要求，不刪 wiki 頁面；過時內容改標記。
10. 改 schema（本文件、`rules/`、`settings.yaml`、欄位）先和使用者討論，同意後再改，`log.md` 記一筆 `schema`。
11. 回覆使用者用繁體中文，先講結果與需要使用者決定的事項。頁面保持精簡。

## 4. 命名

- 內文用繁體中文。景點名稱附原文名（日本景點附日文與英文），寫在 frontmatter 與標題下方。
- 檔名用繁體中文名，不含空白與特殊符號；同名衝突時加區域前綴，例如 `京都-清水寺.md`。
- 連結用 `[[頁面名]]`，與檔名一致，不含副檔名。
- `id` 格式見 `rules/pages.md`（景點 `jp-<區域>-<slug>`、車站 `jp-st-<slug>`、路段 `route-<起點id>--<終點id>`、住宿地區 `jp-stay-<slug>`、來源 `src-<slug>`）。
- 日期一律 `YYYY-MM-DD`；座標用十進位（WGS84）。

## 5. 做什麼之前先讀什麼

| 要做的事 | 先讀 |
|---|---|
| 新增或修改任何頁面 | `rules/pages.md` |
| 處理新來源、處理 inbox、回答問題 | `rules/workflows/ingest.md` |
| 填查證狀態、判斷「已確認」 | `rules/evidence.md` |
| 查交通、建車站／路段／住宿頁 | `rules/transport.md` |
| 推薦、再推薦 | `rules/workflows/recommend.md` |
| 健康檢查 | `rules/workflows/lint.md` |
| 做簡報 | `rules/workflows/slides.md` |
| 說明整體流程（作業步驟三） | `rules/workflows/loop.md` |
| 排行程 | `rules/workflows/trip.md` |
| 使用者給縣市、要一套行程計畫包 | `rules/workflows/trip.md`「行程打包規則」：先排草案給使用者看，說可以才打包成 ZIP |

## 6. 腳本

| 指令 | 做什麼 |
|---|---|
| `python3 scripts/build_index.py` | 產生 `wiki/index.md`、區域頁清單、各頁「附近景點與交通」 |
| `python3 scripts/build_todo.py` | 檢查查證狀態表，產生 `wiki/待查證清單.md` |
| `python3 scripts/lint.py` | 結構與參照檢查（含 inbox 未處理檔案、查證過卻沒有推薦紀錄的景點） |
| `python3 scripts/build_source_map.py` | 產生 `wiki/來源對照表.md`：每頁來源頁對應的原始檔名、網址、被哪些頁引用 |
| `python3 scripts/build_trip.py [--write]` | 讀 `trip-plans/*.yaml`（順序、停留、說明），依 `settings.yaml` 的 `trip:` 算時間並檢查規則；加 `--write` 才寫入 `wiki/trips/`。排行程或調整行程時改計畫檔，不要直接改行程頁 |
| `python3 scripts/gen_slides.py` → `check_slides.py` → `build_slides.py` | 簡報 |

每次新增或修改頁面後，跑 `build_index.py`、`build_todo.py`、`lint.py`。

## 7. log.md

只追加，不改舊內容。每筆開頭用固定前綴：

```
## [2026-11-10] ingest | 嵐山竹林小徑（新增 1 頁、待確認 4 頁）
## [2026-11-10] route | 片瀨江之島站 → 仲見世通（Google 地圖 13 分）
## [2026-11-10] reco | 嵐山竹林小徑：推薦 12 個，勾選 渡月橋、天龍寺；未勾選 …
## [2026-11-10] confirm | 渡月橋 → 已收藏
## [2026-11-10] slides | 江之島新手導覽（12 張）
## [2026-11-10] check | 簡報檢查：發現 N 筆問題
## [2026-11-10] fix | 修正 X
## [2026-11-10] lint | 發現 2 筆問題
## [2026-11-10] schema | 改了什麼、為什麼
```
