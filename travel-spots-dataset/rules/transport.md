# 交通與住宿

使用者只提供景點資料；交通與住宿由 Claude 查。查法的數字與偏好（出發時間、步行圈、大眾運輸圈、轉乘上限、一天移動上限、優先順序）都在 `settings.yaml` 的 `transport` 與 `stay`。

## 資料怎麼串

```
住宿地區（stay_area）──hub_station──▶ 車站（station）
景點／餐飲（spot…）──nearest_station──▶ 車站（station）
車站 ──route──▶ 車站          車站 ──access──▶ 地點          地點 ──walk──▶ 地點
地點 ──route（大眾運輸）──▶ 車站
```

- 所有連線都用 `id`，不用名稱。
- 時間只存在路段頁（`wiki/交通/路段/`），其他頁面要顯示時間時由 `scripts/build_index.py` 帶入。
- 一筆路段一個方向；反方向沒查過不補。

## 每放進一個新景點要查的路段

1. **最近車站 → 景點**（`kind: access`）。有好幾個車站時都查，`nearest_station` 填時間最短的。
2. **景點 ↔ 同區域已有的地點**（`kind: walk`），只查步行圈內的（`transport.walk_circle_max_min`）。
3. **最近車站 → 各住宿地區的轉乘站**（`kind: route`），已經有的不重查。
4. 推薦流程量到的時間，也寫成路段頁，推薦欄位的 `recommendation.route` 指向它。

## 怎麼查、怎麼記

- 一律用 `transport.tool`（Google 地圖）實測；不可用估計、直線距離或網頁文字代替。網頁寫的時間可以記，但 `evidence` 標該網頁的證據狀態，不是「Google 地圖實測」。
- 大眾運輸用 `transport.depart_time` 查，填進 `depart_time`；用了別的時間（例如「立即出發」）要照實寫。
- 記下 `transport.record` 列的項目；`transport.skip` 列的不查。
- 只有範圍（例如「15–23 分」）就 `duration_min: null`，範圍寫在 `note`。
- `duration_min` 超過 `transport.far_note_over_min` 要寫 `distance_note`：單程、來回約多久、為什麼值得、適不適合同一天。
- 查詢日期超過 `transport.recheck_after_days` 天要重查。
- 每查一次 Google 地圖，建一個來源頁 `src-googlemaps-<日期>`（同一天可以合併），路段的 `source` 指向它。

## 用 Google 地圖量時間的做法（2026-12-02 起）

1. 用內建瀏覽器開 `https://www.google.com/maps/dir/?api=1&origin=<起點>&destination=<終點>&travelmode=walking`（大眾運輸改 `transit`），從頁面讀時間與距離。**真的打不開才能說無法量**，並告知使用者暫停；沒試過不可以說做不到。
2. 地名一律寫「日文名＋地區」（例：`山下公園, 横浜市中区`）。只寫簡稱 Google 會解析到別的國家（曾把「山下公園」解析成台中的拉麵店）。
3. **讀回起點與終點解析出的地址，確認在同一個城市才記時間。**
4. 起點是整條街、沒有單一點時，選入口或最有名的門（例：橫濱中華街用善隣門），並在路段頁註明起點是哪一點。
5. 確認店家狀態時，讀店家頁（`get_page_text`）：有「永久歇業」「暫時歇業」就剔除；「已打烊」只是目前不在營業時間，不算歇業。

## 住宿

- 先只做住宿地區（`stay_area`），每個地區至少有一個 `hub_station`。
- 每個優缺點標「來源」或「整理」。使用者已表示住宿不需要查證，只要寫出推薦地區與優缺點；有來源時照樣附上。
- 個別旅館等使用者要訂房再加。

## 排行程時

行程頁已啟用（見 `rules/workflows/trip.md`）：

- 只用路段頁的時間加總，不估計；有一段是 `null` 就標「時間待查」。
- 一天的移動總時間超過 `transport.daily_move_max_min` 要提醒（去遠的區域那天用 `far_day_move_max_min`；排行程時的處理見 `rules/workflows/trip.md` 第 7 節）。
- 時間差不多時依 `transport.priority` 選。
