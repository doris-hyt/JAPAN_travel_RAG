# Lint（健康檢查，使用者要求時執行）

先跑腳本，再做人工檢查。只報告，不擅自大量修改。

```
python3 scripts/lint.py        # 結構檢查
python3 scripts/build_todo.py  # 查證狀態表與待查證清單
```

## `scripts/lint.py` 會檢查

- frontmatter 是合法 YAML；缺必填欄位；列舉值不在 `settings.yaml` 的 `enums` 裡。
- `id` 重複；所有 id 參照找得到頁面：`region`、`nearest_station`、`hub_station`、路段的 `from`／`to`／`source`、`recommendation.route`、`sources`。
- 失效的 `[[連結]]`；孤立頁面（沒有入站連結）。
- `type: restaurant`／`cafe` 放錯資料夾、缺 `cuisine`／`last_order`、出現 `admission`／`category`。
- `type: event`：`date_status` 不合法；已公布卻缺 `start_date`；已公布但 `end_date` 早於今天。
- `origin: suggested` 缺 `recommendation` 或 `recommendation.route`。
- 路段：`walk` 超過 `walk_circle_max_min`、大眾運輸超過 `transit_circle_max_min`、超過 `far_note_over_min` 卻缺 `distance_note`、`transfers` 超過 `transfers_max`、`checked` 超過 `recheck_after_days`。
- 景點缺 `nearest_station`，或最近車站沒有 access 路段。
- 住宿地區缺 `hub_station`。
- `verified` 超過 `evidence.verified_max_age_days`。
- `inbox/` 有未處理檔案；來源頁的 `raw:` 指向不存在的檔案。
- 生成的檔案（`index.md`、區域頁清單）和實際頁面不一致（提示重跑 `build_index.py`）。
- 景點缺 `physical_level`、`suitable_for`、`best_time_of_day`、`estimated_cost_amount`、`suggested_duration_min`（提醒）。

## 人工檢查

- 頁面之間的矛盾資訊。
- 推論沒有標示（來源沒有明說，卻寫成事實）。
- 長期停在 `待確認` 的景點。
- 行程（啟用後）引用的景點已不存在或公休日衝突。
