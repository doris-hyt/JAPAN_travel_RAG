#!/usr/bin/env python3
"""Wiki 結構檢查（rules/workflows/lint.md 的腳本部分）。只報告，不修改。

用法：python3 scripts/lint.py
錯誤（✗）會讓退出碼為 1；提醒（!）不影響退出碼。
"""
import os, re, sys, glob, datetime, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wikilib import load_pages, SETTINGS, ROOT, as_date

E, T, S = SETTINGS["enums"], SETTINGS["transport"], SETTINGS["evidence"]
TODAY = datetime.date.today()
pages, by_id, by_name = load_pages()
errors, warns = [], []
err = lambda p, m: errors.append(f"{p.rel}：{m}")
warn = lambda p, m: warns.append(f"{p.rel}：{m}")

REQUIRED = {
    "spot": ["id", "name", "name_original", "region", "nearest_station", "category", "status", "origin", "sources", "summary", "created", "updated"],
    "restaurant": ["id", "name", "name_original", "region", "nearest_station", "cuisine", "last_order", "status", "origin", "sources", "summary"],
    "cafe": ["id", "name", "name_original", "region", "nearest_station", "cuisine", "last_order", "status", "origin", "sources", "summary"],
    "event": ["id", "name", "region", "date_status", "status", "origin", "sources", "summary"],
    "station": ["id", "name", "lines", "is_hub"],
    "route": ["id", "kind", "from", "to", "mode", "duration_min", "checked", "source", "evidence"],
    "stay_area": ["id", "name", "hub_station"],
    "region": ["id", "name", "country", "hub_station"],
    "country": ["id", "name"],
    "concept": ["id", "name"],
    "source": ["id", "name", "source_type", "provided_by", "reliability"],
}
ENUM_FIELDS = {"category": "category", "best_season": "best_season", "status": "status", "indoor_outdoor": "indoor_outdoor",
               "origin": "origin", "physical_level": "physical_level", "suitable_for": "suitable_for",
               "best_time_of_day": "best_time_of_day", "date_status": "date_status", "source_type": "source_type",
               "reliability": "reliability", "provided_by": "provided_by"}
NO_ENUM = {"status": {"checklist", "trip"}}  # 這些 type 的同名欄位不是列舉

# 1. YAML、必填、列舉、id
seen = {}
for p in pages:
    if p.yaml_error:
        err(p, f"frontmatter 不是合法 YAML：{p.yaml_error}"); continue
    if p.name in ("index", "log") or p.type == "checklist":
        continue
    if not p.type:
        err(p, "缺 type"); continue
    for k in REQUIRED.get(p.type, []):
        if k not in p.fm:
            err(p, f"缺必填欄位 {k}")
    for k, e in ENUM_FIELDS.items():
        v = p.get(k)
        if v is None or p.type in NO_ENUM.get(k, ()):
            continue
        if p.type == "route" and k == "status":
            continue
        for x in (v if isinstance(v, list) else [v]):
            if x not in E[e]:
                err(p, f"{k} 的值「{x}」不在 settings.yaml enums.{e}")
    if p.id in seen:
        err(p, f"id 重複（另見 {seen[p.id]}）")
    seen[p.id] = p.rel

# 1b. 網站收藏查證（有 site_ids 的景點頁）查證完要做過推薦：log.md 要有提到它的 reco 紀錄
# 使用者說不用推薦時，也要記一筆「reco | 名稱：略過（原因）」，才算有交代
_log = os.path.join(ROOT, "wiki", "log.md")
_reco_lines = []
if os.path.exists(_log):
    with open(_log, encoding="utf-8") as f:
        _reco_lines = [l for l in f if re.match(r"##\s*\[[\d-]+\]\s*reco\s*\|", l)]
for p in pages:
    if p.type == "spot" and not p.yaml_error and p.get("site_ids"):
        keys = [p.name, p.id]
        if not any(k and k in l for l in _reco_lines for k in keys):
            warn(p, "查證過的景點還沒有推薦紀錄：照 recommend.md 推薦並記 log.md 的 reco；使用者說不用推薦就記「reco | 名稱：略過（原因）」")

def ref(p, field, v, types=None):
    if v is None:
        return
    t = by_id.get(v)
    if not t:
        err(p, f"{field} 指向不存在的 id：{v}")
    elif types and t.type not in types:
        err(p, f"{field} 應指向 {'/'.join(types)}，實際是 {t.type}：{v}")

# 2. 參照
routes = [p for p in pages if p.type == "route"]
for p in pages:
    if p.type in ("spot", "restaurant", "cafe", "event"):
        if p.get("region") and p.get("region") not in by_name:
            err(p, f"region 找不到區域頁：{p.get('region')}")
        ref(p, "nearest_station", p.get("nearest_station"), ["station"])
        if not p.get("nearest_station"):
            warn(p, "nearest_station 是 null（車站到這裡的時間待查）")
        elif not any(r.get("kind") == "access" and r.get("from") == p.get("nearest_station") and r.get("to") == p.id for r in routes):
            warn(p, "最近車站沒有 access 路段")
        rec = p.get("recommendation")
        if p.get("origin") == "suggested":
            if not rec:
                err(p, "origin: suggested 缺 recommendation")
            else:
                if rec.get("basis") not in E["recommendation_basis"]:
                    err(p, f"recommendation.basis 不合法：{rec.get('basis')}")
                if not rec.get("route"):
                    err(p, "recommendation 缺 route")
                ref(p, "recommendation.route", rec.get("route"), ["route"])
                ref(p, "recommendation.from", rec.get("from"))
        for k in ("transport",):
            if k in p.fm:
                err(p, f"舊欄位 {k} 應拿掉（交通時間改寫在路段頁）")
        if rec and "travel" in rec:
            err(p, "舊欄位 recommendation.travel 應改成 recommendation.route")
        for k in ("physical_level", "suitable_for", "best_time_of_day", "estimated_cost_amount", "suggested_duration_min"):
            if p.get(k) in (None, []) and p.type == "spot":
                warn(p, f"{k} 尚未填")
        v = as_date(p.get("verified"))
        if v and (TODAY - v).days > S["verified_max_age_days"]:
            warn(p, f"verified {v} 超過 {S['verified_max_age_days']} 天，需重新查證")
    if p.type in ("restaurant", "cafe"):
        folder = "餐廳" if p.type == "restaurant" else "咖啡廳甜點"
        if os.path.basename(os.path.dirname(p.path)) != folder:
            err(p, f"type: {p.type} 應放在 {folder}/")
        for k in ("admission", "category"):
            if k in p.fm:
                err(p, f"餐飲頁不應有景點欄位 {k}")
    if p.type == "event":
        ds = p.get("date_status")
        if ds == "已公布" and not p.get("start_date"):
            err(p, "date_status 已公布卻缺 start_date")
        ed = as_date(p.get("end_date"))
        if ds == "已公布" and ed and ed < TODAY:
            err(p, "end_date 已過，date_status 應改為已結束")
    if p.type == "station":
        if p.get("region") and p.get("region") not in by_name:
            err(p, f"region 找不到區域頁：{p.get('region')}")
    if p.type == "stay_area":
        hubs = p.get("hub_station") or []
        if not hubs:
            err(p, "hub_station 至少要一個")
        for h in hubs:
            ref(p, "hub_station", h, ["station"])
    if p.type == "region":
        ref(p, "hub_station", p.get("hub_station"), ["station"])
        for k in ("spots", "restaurants", "cafes", "events"):
            if k in p.fm:
                err(p, f"舊欄位 {k} 應拿掉（清單由 build_index.py 產生）")

# 3. 路段
reco_routes = {(p.get("recommendation") or {}).get("route") for p in pages if isinstance(p.get("recommendation"), dict)}
for r in routes:
    ref(r, "from", r.get("from")); ref(r, "to", r.get("to"))
    ref(r, "transfer_at", r.get("transfer_at"), ["station"])
    ref(r, "source", r.get("source"), ["source"])
    if r.get("kind") not in E["route_kind"]:
        err(r, f"kind 不合法：{r.get('kind')}")
    if r.get("mode") not in E["route_mode"]:
        err(r, f"mode 不合法：{r.get('mode')}")
    exp = f"route-{r.get('from')}--{r.get('to')}"
    if r.id not in (exp, exp + "--transit"):
        err(r, f"id 應為 {exp}")
    ev = str(r.get("evidence") or "")
    if not any(ev.startswith(s) for s in S["states"]):
        err(r, f"evidence 開頭不在 settings.yaml evidence.states：{ev}")
    elif not any(ev.startswith(s) for s in S["strong"]):
        warn(r, f"證據不足（{ev.split('（')[0]}），可用 Google 地圖實測補強")
    d = r.get("duration_min")
    if d is None:
        warn(r, "duration_min 是 null（只有範圍或待查）")
    else:
        lim = T["walk_circle_max_min"] if r.get("mode") == "步行" else T["transit_circle_max_min"]
        if r.id in reco_routes and d > lim:
            warn(r, f"{r.get('mode')} {d} 分超過圈的上限 {lim} 分")
        if d > T["far_note_over_min"] and not r.get("distance_note"):
            err(r, f"{d} 分超過 {T['far_note_over_min']} 分，缺 distance_note")
    if (r.get("transfers") or 0) > T["transfers_max"]:
        warn(r, f"轉乘 {r.get('transfers')} 次，超過 {T['transfers_max']}")
    if r.get("mode") == "大眾運輸" and str(ev).startswith("Google 地圖實測") and r.get("depart_time") != T["depart_time"]:
        warn(r, f"depart_time 不是設定的「{T['depart_time']}」（{r.get('depart_time')}），數字不一定能比較")
    c = as_date(r.get("checked"))
    if c and (TODAY - c).days > T["recheck_after_days"]:
        warn(r, f"checked {c} 超過 {T['recheck_after_days']} 天，要重查")
    if r.get("evidence", "").startswith("Google 地圖實測") and not r.get("checked"):
        err(r, "Google 地圖實測卻沒有 checked 日期")

# 4. 住宿地區到景點區的路段是否齊全（rules/transport.md 第 3 點）
hubs = {h for p in pages if p.type == "stay_area" for h in (p.get("hub_station") or [])}
spot_stations = {p.get("nearest_station") for p in pages if p.type in ("spot", "restaurant", "cafe") and p.get("nearest_station")}
for st in sorted(spot_stations):
    for h in sorted(hubs):
        if h == st:
            continue
        if not any(r.get("kind") == "route" and {r.get("from"), r.get("to")} == {h, st} for r in routes):
            warns.append(f"缺路段：{by_id[h].name if h in by_id else h} → {by_id[st].name if st in by_id else st}（住宿轉乘站到景點最近車站）")

# 5. 連結、孤立頁
names = set(by_name) | {p.id for p in pages if p.id}
inbound = {n: 0 for n in by_name}
for p in pages:
    if p.name == "log":
        continue   # log 是歷史紀錄，舊名稱不追
    body = re.sub(r"`[^`\n]*`", "", p.text)   # 行內程式碼裡的 [[範例]] 不算連結
    for l in re.findall(r"\[\[([^\]|#]+)", body):
        l = l.strip()
        if l.startswith("assets/") or re.search(r"\.(jpg|jpeg|png|gif|webp)$", l, re.I):
            if not os.path.exists(os.path.join(ROOT, l if l.startswith("assets/") else "assets/" + l)):
                err(p, f"圖片不存在：{l}")
            continue
        if l.startswith("inbox/"):   # 連到 inbox 剪藏（唯讀；來源對照表用，讓 Obsidian 的 inbox 檔有反向連結）
            if not os.path.exists(os.path.join(ROOT, l + ".md")):
                err(p, f"inbox 檔案不存在：{l}")
            continue
        if l not in names:
            err(p, f"失效連結 [[{l}]]")
        elif l in inbound and l != p.name:
            inbound[l] += 1
        elif l in by_id and by_id[l].name in inbound and by_id[l].name != p.name:
            inbound[by_id[l].name] += 1
for n, c in inbound.items():
    if c == 0 and n not in ("index", "log") and by_name[n].type not in ("route",):
        warns.append(f"{by_name[n].rel}：孤立頁面（沒有入站連結）")

# 6. inbox 與來源頁
raws = {p.get("raw") for p in pages if p.type == "source" and p.get("raw")}
for f in sorted(glob.glob(os.path.join(ROOT, "inbox", "**", "*.md"), recursive=True)):  # 含子資料夾（2026-12-03 起；原本漏掃）
    if os.path.relpath(f, ROOT).replace(os.sep, "/") not in raws:
        warns.append(f"inbox 未處理：{os.path.relpath(f, ROOT)}")
for p in pages:
    if p.type == "source" and p.get("raw") and not os.path.exists(os.path.join(ROOT, p.get("raw"))):
        err(p, f"raw 指向的檔案不存在：{p.get('raw')}")

# 7. 生成檔是不是最新
snap = {p.path: p.text for p in pages}
idx = os.path.join(ROOT, "wiki", "index.md")
before = open(idx, encoding="utf-8").read()
r = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_index.py")], capture_output=True, text=True)
if "更新 0 個檔案" not in r.stdout:
    warns.append("生成檔原本不是最新的，已重跑 build_index.py：" + r.stdout.strip().splitlines()[0])

print(f"lint：{len(pages)} 頁，錯誤 {len(errors)}，提醒 {len(warns)}")
for e in errors: print("✗", e)
for w in warns: print("!", w)
sys.exit(1 if errors else 0)
