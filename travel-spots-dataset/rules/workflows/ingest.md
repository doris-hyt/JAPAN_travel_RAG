# Ingest 與 Query

欄位格式見 `rules/pages.md`，查證與證據見 `rules/evidence.md`，交通見 `rules/transport.md`。數字與固定列表見 `settings.yaml`。

## Ingest（處理使用者丟進來的圖片、貼文、文章、筆記）— 一次一個

1. **讀取來源**。圖片用視覺辨識景點並擷取圖中文字（營業時間、價格、地址）；貼文或文章擷取景點與資訊。沒有把握是哪個景點時，先問使用者，不要硬猜。
2. **查證**：網路搜尋交叉確認座標、地址、營業時間、門票、公休，優先官方網站。Claude 自己找的資料標 `provided_by: claude-verify`（見 `rules/evidence.md`）。
3. **存來源**：每個讀過的網頁，擷取筆記存入 `raw/web/<來源id>.md`，並建 `wiki/sources/<來源id>.md`；圖片來源也建來源頁。
4. **建立／更新景點頁**：已有頁面就合併新資訊，更新 `updated`、`verified`、`sources`，不覆蓋舊來源。填「## 查證狀態」表。
5. **查交通**：照 `rules/transport.md`「每放進一個新景點要查的路段」建車站頁與路段頁，填 `nearest_station`。
6. **產生推薦清單**：照 `rules/workflows/recommend.md`，此時只列清單，不建頁。
7. **重新產生索引**：執行 `python3 scripts/build_index.py`（會更新 `wiki/index.md`、區域頁清單、各頁的「附近景點與交通」）與 `python3 scripts/build_todo.py`。區域頁只需手動調整動線與建議天數的文字。
8. **追加 `wiki/log.md`**（`ingest` 一筆）。
9. **報告**：列出新增／修改的頁面、關鍵資訊（位置、營業時間、公休、費用）、不確定處，再呈現推薦清單讓使用者勾選。使用者不需要審核頁面；勾選完成前不處理下一個來源。

`status` 由證據決定，使用者不審核：建頁或更新後，依 `rules/evidence.md`「已確認」的判定寫入 `status`（符合＝`已收藏`，否則＝`待確認`），補到來源後再升級，狀態變更記入 `log.md`。

## Inbox（使用者放進 `inbox/` 的網頁剪藏全文）

`inbox/` 是使用者自己的資料來源。Claude 不搬移、不改名、不修改。

1. **找未處理檔案**：`inbox/` 裡沒有被任何來源頁 `raw:` 指向的檔案（`scripts/lint.py` 會列出）。使用者說「處理 inbox」時執行；每次開始工作若發現未處理檔案，先告知使用者。
2. **判讀**：用 `source` 網址與內文辨識是哪個景點或店家、新景點還是既有景點的補充。沒把握先問。剪藏常是機器翻譯，名稱以官網或 Google 地圖原文為準，翻譯不一致寫在「來源與備註」。
3. **建來源頁**：每檔一頁，`provided_by: user`，`raw: inbox/檔名.md`，`url` 用 frontmatter 的 `source`，`retrieved` 用 `created`。
4. **整合**：既有景點合併新資訊；新景點建頁，`origin: user`、`recommendation: null`，`status` 依證據判定（見 `rules/evidence.md`），並照 `rules/transport.md` 查交通。
5. **衝突**：依 `rules/evidence.md` 並列，告知使用者。原本「待查證」的欄位被官方補上後，更新並拿掉標記。
6. **更新**：查證狀態表、相關概念頁，跑 `build_index.py`、`build_todo.py`，`log.md` 記 `ingest`（註明檔名）。
7. **報告**：預設逐檔；使用者說「一次整合」時可一次處理多檔，報告仍逐檔列。不需使用者審核頁面。
8. 處理完一個景點或店家後，照 `rules/workflows/recommend.md` 推薦。

## 圖片（`assets/`）

- `assets/` 唯讀，不修改、不改名。
- 景點頁以 `![[assets/檔名]]` 嵌入；第一張作為 `cover`，其餘放 `gallery`。
- 圖對應到景點後，把檔名寫進該頁的 `sources`（`type: image`）。
- 辨識不確定時，列出候選景點與判斷依據，請使用者確認。
- 圖中擷取的資訊（價格、時間）視為來源之一，仍需查證。

## 網站匯出的收藏清單（CSV，`/spot-verify`）

網站收藏的景點介紹是 AI 整理的，只算待查證，**不能直接進收藏庫**；要照本收藏庫規則重新查證。

1. **存檔**：CSV 複製（不是移動）到 `raw/collections/`，檔名不變；同名檔已存在就不覆蓋，加 `-2` 之類的尾碼。複製檔不再修改。
2. **處理哪些列**：狀態＝待查證（有 AI 介紹）和待補充（只有名稱與推薦理由，名稱是 AI 寫的、網站沒驗證過距離）；已查證的跳過。待補充的先確認景點真的存在、真的在附近；餐廳、咖啡廳甜點、活動還要用 Google 地圖確認營業中（`recommend.md` 流程第 2 步）；查不到就在回報列為「找不到這個景點」，不寫進收藏庫。
3. **先找 inbox**：查證每個景點前，先看 `inbox/`（含子資料夾）有沒有這個景點的官網或剪藏資料；有就照上面「Inbox」流程先建來源頁（`provided_by: user`），優先於自己上網查的來源（`evidence.md` 的來源優先順序）。也要看 `lint.py` 有沒有「inbox 未處理」的提醒。
4. **查證**：照 `rules/pages.md`、`rules/evidence.md`。CSV 的座標是網站向 OpenStreetMap 查的，只能當參考，不算「Google 地圖實測」。「你的想法」照原文放進頁面，不改寫、不補細節；「AI 推薦的附近景點」不直接寫進頁面。
5. **對應網站**：把 CSV 的 `id` 寫進景點頁 `site_ids`（要加引號，例：`["kyoto-kinkakuji::龍安寺"]`）；收藏庫已有該景點的頁面就只加 `site_ids`。名稱盡量與 CSV 的「名稱」一致（`name`、`name_original` 或 `aliases`）。
6. **推薦**：查證完照 `recommend.md` 推薦，並在 `log.md` 記 `reco`。
7. 全部完成後 `log.md` 記一筆 `ingest`。

## Query（回答問題）

1. 先讀 `wiki/index.md` 找相關頁面，再讀頁面內容回答，附上引用頁面的連結。交通時間從路段頁取。
2. wiki 不足以回答時，說明缺口，建議補什麼來源或是否直接上網查。
3. 有價值的比較、分析、推薦，詢問使用者是否存回 wiki，並記入 log。
