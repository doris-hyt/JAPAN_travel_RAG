# 頁面類型與欄位（資料契約）

每種頁面的 frontmatter 欄位、型別固定，不可自創同義欄位。列舉值見 `settings.yaml` 的 `enums`，這裡不重寫。新增欄位前先和使用者討論，改完更新本檔、`settings.yaml` 與 `scripts/lint.py`，並在 `log.md` 記一筆 `schema`。

共通規則：

- 未知填 `null`（或 `[]`），不要猜。
- frontmatter 裡的 `[[連結]]` 要加引號並寫成清單：`nearby: ["[[渡月橋]]", "[[天龍寺]]"]`。內文的連結不加引號。
- `id` 建立後永不更改；其他頁面與腳本都用 `id` 引用。
- 景點、餐廳、咖啡廳、活動頁要有 `summary`：一句話摘要，`index.md` 與區域頁清單、聊天機器人都用它。
- 自動產生的段落夾在 `<!-- auto:start -->` 與 `<!-- auto:end -->` 之間，由 `scripts/build_index.py` 覆寫；手寫備註放在 `auto:end` 之後。
- **交通時間只寫在路段頁（route）**。景點、餐飲、住宿頁只寫 `nearest_station`（車站 id），不寫分鐘數。

| 類型 | `type` | 放在 | 誰寫 |
| --- | --- | --- | --- |
| 景點 | `spot` | `wiki/<國家>/<區域>/` | Claude |
| 餐廳、小吃 | `restaurant` | `wiki/<國家>/<區域>/餐廳/` | Claude |
| 咖啡廳、甜點 | `cafe` | `wiki/<國家>/<區域>/咖啡廳甜點/` | Claude |
| 活動 | `event` | `wiki/<國家>/<區域>/活動/` | Claude |
| 車站 | `station` | `wiki/交通/車站/` | Claude |
| 路段 | `route` | `wiki/交通/路段/` | Claude |
| 住宿地區 | `stay_area` | `wiki/住宿/` | Claude |
| 區域 | `region` | `wiki/<國家>/<區域>/<區域>.md` | Claude；清單段落由腳本產生 |
| 國家 | `country` | `wiki/<國家>/<國家>.md` | Claude |
| 概念 | `concept` | `wiki/concepts/` | Claude |
| 來源 | `source` | `wiki/sources/` | Claude |

---

## 景點頁 `type: spot`

```yaml
---
type: spot
id: jp-kyoto-arashiyama-bamboo-grove
name: 嵐山竹林小徑            # 繁中名稱
name_original: 嵐山竹林の小径   # 當地語言原文
name_en: Arashiyama Bamboo Grove
aliases: []                    # 搜尋用的其他叫法，例：[竹林小徑, 竹林之道]
site_ids: []                   # 網站收藏的 id（選填，/spot-verify 寫入），例：["kyoto-kinkakuji", "kyoto-kinkakuji::龍安寺"]；網站用它把收藏對應成「已查證」
summary: 竹林間的步道，清晨人少   # 一句話摘要
country: 日本
country_code: JP
region: 京都-嵐山              # 對應區域頁名稱
address: null
lat: 35.0170                   # 數字；查不到填 null
lng: 135.6713
map_url: null
nearest_station: jp-st-saga-arashiyama   # 車站頁的 id；沒有車站頁就先建，查不到填 null
category: [自然, 街區散步]
opening_hours: 全天開放
closed_days: null
admission: 免費
admission_amount: 0            # 成人價格數值；免費為 0；不明為 null
currency: JPY
suggested_duration_min: 45
best_time_of_day: [清晨, 傍晚]
best_time_note: 清晨人少、光線好
physical_level: 輕鬆
physical_note: 路面平坦、無階梯
suitable_for: [親子, 情侶, 朋友]
estimated_cost_amount: 0       # 每人預估花費（門票＋典型餐飲／體驗，不含交通）
estimated_cost_note: 免費；周邊小吃約 500–1000 日圓
best_season: [春, 秋]
seasonal_notes: null
indoor_outdoor: 戶外
rain_friendly: false
status: 待確認                 # 依證據決定（核心欄位都已確認＝已收藏，否則待確認）；使用者不審核
origin: user
recommendation: null           # origin 為 suggested 時必填，見下方
sources:
  - type: image
    ref: assets/IMG_001.jpg
    retrieved: 2026-11-10
verified: 2026-11-10           # 營業時間／價格最後查證日
cover: assets/IMG_001.jpg
gallery: []
nearby: ["[[渡月橋]]"]
tags: []
created: 2026-11-10
updated: 2026-11-10
---
```

與舊版的差別：拿掉 `transport`（改由路段頁產生），`nearest_station` 從車站名稱改成車站 id，新增 `aliases`、`summary`。

### 推薦欄位 `recommendation`

`origin: suggested` 必填，`origin: user` 填 `null`。只記「誰推薦、為什麼」，**交通時間寫在路段頁**。

```yaml
recommendation:
  from: jp-kyoto-arashiyama-bamboo-grove   # 觸發這次推薦的景點 id
  basis: 地理相近                           # settings.yaml enums.recommendation_basis
  reason: 同在嵐山，竹林之後步行可達，可接續參觀庭園
  route: route-jp-kyoto-arashiyama-bamboo-grove--jp-kyoto-tenryuji   # 量時間的那筆路段頁 id
```

### 內文章節

沒有資料的章節保留標題並寫「（待補）」。

```markdown
# 嵐山竹林小徑
（原文名・英文名）

![[assets/IMG_001.jpg]]

## 簡介
## 看點與體驗
## 實用資訊
（開放時間、門票的人讀版，與 frontmatter 一致；交通不寫分鐘數）
## 美食與周邊
## 附近景點與交通
<!-- 自動產生：scripts/build_index.py 從路段頁產生，不要手改 -->
## 推薦候選（未收藏）
（選填，查證過、做過推薦的景點才有；格式見下方說明）
## 來源與備註
（來源列表；資訊矛盾或不確定處在此標出）
## 查證狀態
（官網狀態與逐欄證據表，格式見 rules/evidence.md）
```

### 「推薦候選（未收藏）」段（2026-12-03 起）

推薦流程查出來的候選，先寫在景點頁這一段，不另外建頁，使用者勾選才建頁（`recommend.md` 第 7～8 步）。

- 表格欄位固定：類別｜名稱｜步行｜依據｜確認狀況｜狀態。
- 步行時間寫 Google 地圖實測，標查詢日、起點，並指向來源頁；起點是整條街時註明用哪一點。
- 確認狀況照實寫：是否在 Google 地圖找到、有無歇業標示、哪些欄位待查證、活動日期與來源。**這裡不是查證完的資料**，所以營業時間等不寫成確定事實。
- 狀態：未勾選／已收藏（改成 `[[建好的頁面]]` 連結）／不要。
- 這段**不進問答索引**（`scripts/build-rag.mjs` 會略過），AI 旅遊助手不會引用。
- 沒做推薦或略過時不要這段，改在 `log.md` 記 `reco | 名稱：略過（原因）`。

---

## 餐廳頁 `type: restaurant` 與咖啡廳甜點頁 `type: cafe`

兩種欄位相同，只是 `type` 與資料夾不同。

與景點頁共用：`id`、`name`、`name_original`、`name_en`、`aliases`、`country`、`country_code`、`region`、`address`、`lat`、`lng`、`map_url`、`nearest_station`、`opening_hours`、`closed_days`、`currency`、`estimated_cost_amount`、`estimated_cost_note`、`physical_level`、`physical_note`、`suitable_for`、`seasonal_notes`、`indoor_outdoor`、`rain_friendly`、`status`、`origin`、`recommendation`、`sources`、`verified`、`cover`、`gallery`、`nearby`、`tags`、`created`、`updated`。

不用的景點欄位：`category`、`admission`、`admission_amount`、`suggested_duration_min`、`best_time_of_day`、`best_season`。

餐飲專用欄位：

```yaml
cuisine: 海鮮丼、吻仔魚
seats: null                  # 來源沒寫填 null
reservation: null
last_order: 平日 20:00／週六日與假日 20:30
visit_note: 待查證            # 最佳時段、排隊情況
```

內文章節：簡介、看點與體驗（招牌菜）、實用資訊、附近景點與交通、來源與備註、查證狀態。

---

## 活動頁 `type: event`

有日期的活動（燈飾、祭典、季節展覽）獨立成頁，不套用景點的營業時間欄位。

```yaml
---
type: event
id: jp-kanagawa-enoshima-houseki-2026
name: 湘南の宝石 2026-2027
name_original: 湘南の宝石
country: 日本
country_code: JP
region: 神奈川-江之島
venue: "[[江之島海蠟燭展望燈塔]]"   # 沒有景點頁就寫文字
address: null
start_date: null                    # 沒公布填 null
end_date: null
date_status: 日期待查證
year: 2026
admission_note: 待查證
official_url: null
status: 待確認
origin: suggested
recommendation: null
sources: []
verified: 2026-11-13
nearby: []
tags: [燈飾, 冬季]
created: 2026-11-13
updated: 2026-11-13
---
```

- 內文章節：簡介、日期與時間、費用、怎麼去、來源與備註、查證狀態（要有「日期」這一列）。
- `date_status: 日期待查證` 時日期填 `null`，**不用去年的日期代替**；去年的日期只能寫在內文並標年度。

---

## 車站頁 `type: station`

```yaml
---
type: station
id: jp-st-katase-enoshima      # jp-st-<站名 slug>
name: 片瀬江ノ島站
name_original: 片瀬江ノ島駅
lines: [小田急江之島線]
region: 神奈川-江之島           # 不屬於任何區域頁就填 null
lat: null
lng: null
is_hub: false                  # 轉乘站（藤澤、鎌倉、新宿）填 true
sources: []
created: 2026-11-17
updated: 2026-11-17
---
```

內文：一兩句說明（例如「小田急江之島線終點站」）。「## 路段」由腳本產生。

## 路段頁 `type: route`

**交通時間唯一的存放處。** 一筆一個方向，反方向沒查過就不要補。

- 檔名：`<起點名>→<終點名>.md`；同一對起訖有第二種交通方式時，大眾運輸那筆檔名加「（大眾運輸）」，`id` 加 `--transit`。
- `kind`：`access`＝車站到地點（步行）；`walk`＝地點之間步行；`route`＝大眾運輸（車站之間，或地點到車站）。

```yaml
---
type: route
id: route-jp-st-katase-enoshima--jp-kanagawa-enoshima-benzaiten-nakamise   # route-<from>--<to>
kind: access                   # access（車站→地點）、walk（地點之間步行）、route（車站之間）
from: jp-st-katase-enoshima    # 只能寫 id
to: jp-kanagawa-enoshima-benzaiten-nakamise
mode: 步行                      # 步行／大眾運輸
lines: []                      # 大眾運輸經過的路線
transfers: 0
transfer_at: null              # 轉乘站 id
duration_min: 13               # 只填 Google 地圖實測或有來源的數字；只有範圍填 null
distance_m: 900
note: 經江の島弁天橋
depart_time: null              # 大眾運輸填查詢的出發時間，預設見 settings.yaml
map_url: null
checked: 2026-11-10            # 查詢日期
source: src-googlemaps-20261110
evidence: Google 地圖實測       # rules/evidence.md 的證據狀態
distance_note: null            # duration_min 超過 settings.transport.far_note_over_min 時必填
created: 2026-11-17
updated: 2026-11-17
---
```

內文：一行人讀版，例如「片瀬江ノ島站 → 江之島弁財天仲見世通：步行 13 分（Google 地圖，2026-11-10）」。

## 住宿地區頁 `type: stay_area`

```yaml
---
type: stay_area
id: jp-stay-fujisawa-station
name: 藤澤站附近
hub_station: [jp-st-fujisawa]  # 至少一個；沒有車站頁就先建
suits: [想看江之島的夕陽或夜間點燈]
sources: []
created: 2026-11-17
updated: 2026-11-17
---
```

內文用表格列出特色、優點、缺點，每列標「來源」或「整理」（沒有來源的建議）：

```markdown
| 類型 | 內容 | 依據 |
|---|---|---|
| 優點 | 離江之島近，早上不用趕車 | 整理 |
| 特色 | 市中心，有小町通與商店街 | [[src-livejapan-kamakura-stay]] |
```

個別旅館（`type: lodging`）等真的要訂房再加，規格先不定。

---

## 區域頁 `type: region`

區域＝城市或片區（例：京都-嵐山），把景點聚成可走的群組。

```yaml
---
type: region
id: jp-kyoto-arashiyama
name: 京都-嵐山
country: 日本
country_code: JP
lat: 35.0094            # 區域中心點
lng: 135.6668
hub_station: jp-st-saga-arashiyama   # 車站 id
suggested_days: 0.5
best_season: [春, 秋]
created: 2026-11-10
updated: 2026-11-10
---
```

舊版的 `spots`、`restaurants`、`cafes`、`events` 清單改由 `scripts/build_index.py` 依頁面的 `region` 自動產生，不手寫。內文：區域概述、交通方式與怎麼抵達（連到車站頁，不寫分鐘數）、「## 列表」（自動產生，分景點、餐廳、咖啡廳甜點、活動）。

## 國家頁 `type: country`

放於 `wiki/<國家>/<國家>.md`。frontmatter：`id`、`name`、`country_code`、`currency`、`created`、`updated`（舊版的 `regions` 清單拿掉，改由腳本產生）。內文：旅遊概況、交通票券與通用注意事項（日本：IC 卡、票券、禮儀、退稅）、「## 區域列表」（自動產生）。

## 概念頁 `type: concept`

放於 `wiki/concepts/`，把跨景點的基本概念整理給初學者，內容只能來自來源頁。

```yaml
---
type: concept
id: concept-enoshima-overview
name: 江之島是什麼
sources: [src-smtrc-enoshima, src-kanagawa-enoshima-shrine]
spots: ["[[江島神社邊津宮]]"]
created: 2026-11-10
updated: 2026-11-10
---
```

內文每段事實後面標來源頁，例如「（來源：[[src-smtrc-enoshima]]）」。沒有來源的建議標「（我的整理）」。

## 來源頁 `type: source`

放於 `wiki/sources/`，每個 ingest 的來源一頁。

```yaml
---
type: source
id: src-smtrc-enoshima
name: 藤澤市 町のアーカイブス 江の島
url: https://smtrc.jp/town-archives/city/fujisawa/p02.html?id=a04
source_type: web
raw: raw/web/src-smtrc-enoshima.md   # Claude 查證用：raw/web/；使用者剪藏：inbox/檔名.md
retrieved: 2026-11-10
reliability: 中             # 高（官方）／中（觀光協會、媒體）／低（個人部落格）
provided_by: user           # user（計入 ingest 數）／claude-verify（查證用，不計入）
used_by: [江島神社邊津宮]
---
```

內文：摘要、擷取重點、可靠度說明、限制。`raw/web/` 存的是工具回傳的擷取筆記，不是網頁全文。
