#!/usr/bin/env python3
"""行程頁產生器：讀 trip-plans/<檔名>.yaml（去哪、順序、停留、說明），算時間、檢查規則，寫成 wiki/trips/<檔名>.md。

用法：
  python scripts/build_trip.py                 只檢查 trip-plans/ 裡所有計畫，印出時間與規則檢查（不寫檔）
  python scripts/build_trip.py --write         檢查並寫入 wiki/trips/
  python scripts/build_trip.py 計畫.yaml ...    只處理指定的計畫
  python scripts/build_trip.py --out 路徑.md    寫到別的地方（比對用）
  python scripts/build_trip.py --buffer transit=5,between_stops=0   暫時改緩衝（比對舊算法用，不改 settings.yaml）

分工（rules/workflows/trip.md「排行程的步驟」）：
  - 計畫檔由 AI 或使用者寫：順序、停留分鐘、說明。不寫時間。
  - 本腳本算時間：下一站到達 ＝ 上一站到達 ＋ 停留 ＋ 路段分鐘（只用路段頁）＋ 緩衝（settings.yaml trip.buffer_min）。
  - 本腳本檢查：移動上限、每天時間範圍、主要景點數、自由時間、下午休息、遠的區域不連排（trip.no_consecutive_far_days 為 true 時才檢查）。
    檢查結果寫進行程頁每一天的最後；不會自動刪景點（刪哪個是 AI 與使用者的判斷）。
退出碼：計畫檔有格式錯誤（找不到頁面 id 等）時為 1；規則檢查沒過不算錯誤。
"""
import os, re, sys, glob, argparse, datetime
import yaml
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wikilib import SETTINGS, ROOT, load_pages

sys.stdout.reconfigure(encoding="utf-8")
PLANS = os.path.join(ROOT, "trip-plans")
OUT_DIR = os.path.join(ROOT, "wiki", "trips")
TR = SETTINGS["transport"]
TP = SETTINGS["trip"]

MAIN_TYPES = {"spot", "event"}          # 算「主要景點」的頁面類型（餐廳、咖啡廳、車站、自由時間不算）


def hm(t):
    h, m = str(t).split(":")
    return int(h) * 60 + int(m)


def fmt(x):
    return f"{x // 60:02d}:{x % 60:02d}"


class Trip:
    def __init__(self, plan_path, buffer):
        self.path = plan_path
        self.plan = yaml.safe_load(open(plan_path, encoding="utf-8"))
        self.buffer = buffer
        self.errors = []
        self.pages, self.by_id, _ = load_pages()
        self.routes = {}
        for p in self.pages:
            if p.type == "route" and p.get("from") and p.get("to"):
                self.routes.setdefault((p.get("from"), p.get("to")), []).append(p)

    # ---------- 查資料 ----------
    def page(self, pid):
        p = self.by_id.get(pid)
        if not p:
            self.errors.append(f"找不到頁面 id：{pid}")
        return p

    def label(self, pid):
        p = self.by_id.get(pid)
        return f"[[{p.get('name') or p.name}]]" if p else str(pid)

    def expand(self, text):
        """文字裡的 {{頁面 id}} → [[頁面名稱]]"""
        return re.sub(r"\{\{([a-z0-9-]+)\}\}", lambda m: self.label(m.group(1)), str(text or ""))

    def leg(self, a, b):
        """(kind, 分鐘, 路段 id, 交通方式)。kind：ok 實測／ref 只有反方向／none 沒有路段頁。同一對有兩筆時優先步行。"""
        for key, kind in (((a, b), "ok"), ((b, a), "ref")):
            if key in self.routes:
                r = sorted(self.routes[key], key=lambda r: 0 if r.get("mode") == "步行" else 1)[0]
                if r.get("duration_min") is not None:
                    return kind, int(r.get("duration_min")), r.id, r.get("mode")
        return "none", None, None, None

    # ---------- 算一天 ----------
    def build_day(self, D):
        B = self.buffer
        rows, legs = [], []
        prev, prev_end = None, None
        for s in D["stops"]:
            sid, stay = s.get("spot"), int(s.get("stay") or 0)
            if sid:
                self.page(sid)
            if prev is None:
                arrive, leg = hm(D["start"]), None
            elif prev["spot"] and sid:
                kind, mins, rid, mode = self.leg(prev["spot"], sid)
                wait = B["transit"] if mode == "大眾運輸" else B["walk"]
                extra = B["between_stops"] if stay > 0 else 0
                arrive = prev_end + (mins if kind != "none" else B["no_route"]) + (wait if kind != "none" else 0) + extra
                leg = (kind, mins, rid, mode)
            else:
                arrive, leg = prev_end + B["free"], ("free", None, None, None)
            if s.get("at"):
                arrive = hm(s["at"])
            if rows and leg:
                rows[-1]["leg"] = leg
            legs.append(leg)
            # kind：free＝自由時間、cafe＝咖啡休息；沒有地點（spot: null）預設是自由時間
            kind = s.get("kind") or ("free" if sid is None else None)
            rows.append({"spot": sid, "stay": stay, "kind": kind, "note": s.get("note") or "", "arrive": arrive, "leg": None})
            prev, prev_end = {"spot": sid}, arrive + stay
        ok = sum(l[1] for l in legs if l and l[0] == "ok")
        ref = sum(l[1] for l in legs if l and l[0] == "ref")
        none = sum(1 for l in legs if l and l[0] == "none")
        first = next((l for l in legs if l and l[0] in ("ok", "ref")), None)
        far = bool(first and first[1] >= TP["far_day_min"])
        return {"D": D, "rows": rows, "ok": ok, "ref": ref, "none": none, "far": far}

    # ---------- 檢查規則（settings.yaml）----------
    def check_day(self, d, is_first, is_last):
        D, rows, out = d["D"], d["rows"], []
        cap = TR["far_day_move_max_min"] if d["far"] else TR["daily_move_max_min"]
        move = d["ok"] + d["ref"]
        if move > cap:
            out.append(f"移動合計 {move} 分，超過上限 {cap} 分{'（遠的區域那天的上限）' if d['far'] else ''}")
        w0, w1 = hm(TP["day_window"][0]), hm(TP["day_window"][1])
        # 預設 09:00 出門；行程趕的那天可以提早，但不早於 trip.earliest_start
        if not is_first and rows[0]["arrive"] < hm(TP["earliest_start"]):
            out.append(f"{fmt(rows[0]['arrive'])} 出門，早於最早的 {TP['earliest_start']}")
        end = rows[-1]["arrive"] + rows[-1]["stay"]
        if end > w1:
            out.append(f"{fmt(end)} 才結束，晚於 {TP['day_window'][1]}")
        types = [self.by_id[r["spot"]].type if r["spot"] in self.by_id else None for r in rows]
        # 主要景點：景點／活動頁、停留夠久、不是當自由時間用的（路過的十字路口、拍照點不算）
        mains = sum(1 for t, r in zip(types, rows) if t in MAIN_TYPES and r["stay"] >= TP["main_spot_min_stay"] and r["kind"] != "free")
        lo, hi = TP["main_spots_per_day"]
        if mains > hi:
            out.append(f"主要景點 {mains} 個，超過 {hi} 個")
        # 抵達日只有半天（從 trip.arrival_day_start 才開始），不要求自由時間
        if not is_first and not any(r["kind"] == "free" and r["stay"] >= TP["free_time_min"] for r in rows):
            out.append(f"沒有 {TP['free_time_min']} 分的自由時間")
        c0, c1 = (hm(x) for x in TP["cafe_break"]["window"])
        has_cafe = any((t == "cafe" or r["kind"] == "cafe") and r["arrive"] < c1 and r["arrive"] + r["stay"] > c0 for t, r in zip(types, rows))
        if not has_cafe and not (is_last and end <= c0):          # 只排上午的離開日不用
            out.append(f"{TP['cafe_break']['window'][0]}–{TP['cafe_break']['window'][1]} 沒有排咖啡休息")
        return out

    # ---------- 產出 ----------
    def leg_text(self, leg):
        kind, mins, _, mode = leg
        return {"ok": f"{mode} {mins} 分", "ref": f"{mode} 反方向 {mins} 分（參考，這個方向沒量）",
                "none": "時間待查（路段頁沒有）", "free": "自由安排"}[kind]

    def day_md(self, d, checks):
        D = d["D"]
        s = f"### Day {D['day']}｜{D['theme']}\n"
        s += "| 預估時間 | 地點 | 停留 | 到下一站 | 說明 |\n|---|---|---|---|---|\n"
        for r in d["rows"]:
            word = {"free": "自由時間", "cafe": "咖啡休息"}.get(r["kind"])
            if r["spot"]:
                place = f"{word}：{self.label(r['spot'])}" if word else self.label(r["spot"])
            else:
                place = word or "自由時間"
            stay = f"{r['stay']} 分" if r["stay"] else "—"
            leg = self.leg_text(r["leg"]) if r["leg"] else "—"
            s += f"| {fmt(r['arrive'])} | {place} | {stay} | {leg} | {self.expand(r['note'])} |\n"
        s += f"\n- 已量路段合計 {d['ok']} 分" + (f"，另有反方向參考 {d['ref']} 分" if d["ref"] else "") + (f"，{d['none']} 段時間待查" if d["none"] else "") + "。\n"
        if checks:
            s += "- 規則檢查沒過：" + "；".join(checks) + "（規則見 rules/workflows/trip.md）。\n"
        if d.get("stay") and not d.get("is_last"):   # 最後一天（離開日）沒有「今晚」：5 天 4 夜只有前 4 天要住
            moved = d.get("prev_stay") and d["prev_stay"] != d["stay"]
            s += f"- 今晚住宿：{self.label(d['stay'])}" + (f"（換旅館：{self.label(d['prev_stay'])} → {self.label(d['stay'])}）" if moved else "") + "\n"
        s += f"- 雨天備案：{self.expand(D.get('rain_text', ''))}\n"
        return s

    def build(self):
        P = self.plan
        days = [self.build_day(D) for D in P["days"]]
        checks = [self.check_day(d, i == 0, i == len(days) - 1) for i, d in enumerate(days)]
        # 每一晚的住宿（2026-11-25 起）：每天可以寫 stay（當天晚上住的住宿地區 id）；沒寫就用整份的 stay。
        # 規則：換旅館次數不超過 trip.max_stay_changes；每天第一站是前一晚住宿的轉乘站、最後一站是當晚住宿的轉乘站
        stays = [D.get("stay") or P["stay"] for D in P["days"]]
        for i, d in enumerate(days):
            d["stay"] = stays[i]
            d["prev_stay"] = stays[i - 1] if i > 0 else None
            d["is_last"] = i == len(days) - 1
        hubs = lambda sid: list(self.by_id[sid].get("hub_station") or []) if sid in self.by_id else []
        for i, d in enumerate(days):
            start_stay = stays[i - 1] if i > 0 else stays[0]
            first, last = d["rows"][0]["spot"], d["rows"][-1]["spot"]
            if first and hubs(start_stay) and first not in hubs(start_stay):
                checks[i].append(f"第一站 {self.label(first)} 不是出發住宿 {self.label(start_stay)} 的轉乘站")
            if i < len(days) - 1 and last and hubs(stays[i]) and last not in hubs(stays[i]):
                checks[i].append(f"最後一站 {self.label(last)} 不是當晚住宿 {self.label(stays[i])} 的轉乘站")
        changes = sum(1 for i in range(1, len(stays)) if stays[i] != stays[i - 1])
        if changes > TP.get("max_stay_changes", 99):
            checks[0].append(f"全程換 {changes} 次旅館，超過上限 {TP['max_stay_changes']} 次（可以調日程順序讓住宿連續）")
        if TP.get("no_consecutive_far_days"):
            for i in range(1, len(days)):
                if days[i]["far"] and days[i - 1]["far"]:
                    checks[i].append(f"和前一天都是遠的區域（單程 ≥ {TP['far_day_min']} 分），中間要插一天市區")
        self.days, self.checks = days, checks
        bul = lambda xs: "\n".join("- " + self.expand(x) for x in (xs or []))
        today = datetime.date.today().isoformat()
        fm = {
            "type": "trip", "id": P["id"], "name": P["name"], "country_code": P["country_code"],
            "regions": P["regions"], "days_count": len(days), "status": P.get("status", "草案"),
            "stay": stays[0], "stays": stays[:-1] or stays[:1], "start_date": P.get("start_date"), "month": P.get("month"),
            "plan": f"trip-plans/{os.path.basename(self.path)}",
            "days": [{
                "day": d["D"]["day"], "theme": d["D"]["theme"],
                "stops": [{"spot": r["spot"], "start": fmt(r["arrive"]), "duration_min": r["stay"],
                           "route_to_next": r["leg"][2] if r["leg"] and r["leg"][0] == "ok" else None}
                          for r in d["rows"] if r["spot"]],
                "rain_plan": d["D"].get("rain_plan", []),
            } for d in days],
            "created": str(P.get("created", today)), "updated": today,
        }
        head = "---\n" + yaml.safe_dump(fm, allow_unicode=True, sort_keys=False, width=1000) + "---\n\n"
        body = f"""<!-- 這頁由 scripts/build_trip.py 從 {fm['plan']} 產生；要改行程請改計畫檔再重跑，不要直接改這頁 -->
# {P['name']}

{self.expand(P.get('lead', ''))}

## 前言與假設
{bul(P.get('intro'))}

## 每日時間軸
""" + "\n".join(self.day_md(d, c) for d, c in zip(days, checks)) + f"""
## 注意事項
{bul(P.get('notes'))}

## 星期幾會影響（日期定了再對照）
{bul(P.get('weekday'))}

## 備案與可替換
{bul(P.get('alternatives'))}
"""
        return head + body

    def report(self):
        print(f"== {self.plan['name']}（{os.path.relpath(self.path, ROOT)}）")
        for d, c in zip(self.days, self.checks):
            rows = d["rows"]
            end = rows[-1]["arrive"] + rows[-1]["stay"]
            tag = "遠" if d["far"] else "近"
            print(f"  Day {d['D']['day']}［{tag}］{fmt(rows[0]['arrive'])}–{fmt(end)}，移動 {d['ok'] + d['ref']} 分（實測 {d['ok']}、反方向 {d['ref']}、待查 {d['none']} 段）")
            for x in c:
                print(f"    ! {x}")
        for e in self.errors:
            print(f"  ✗ {e}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("plans", nargs="*")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--out")
    ap.add_argument("--buffer", default="")
    a = ap.parse_args()
    buffer = dict(TP["buffer_min"])
    for kv in filter(None, a.buffer.split(",")):
        k, v = kv.split("=")
        buffer[k.strip()] = int(v)
    plans = a.plans or sorted(glob.glob(os.path.join(PLANS, "*.yaml")))
    bad = False
    for path in plans:
        t = Trip(path, buffer)
        text = t.build()
        t.report()
        if t.errors:
            bad = True
            continue
        if a.out or a.write:
            out = a.out or os.path.join(OUT_DIR, t.plan["file"] + ".md")
            os.makedirs(os.path.dirname(out), exist_ok=True)
            open(out, "w", encoding="utf-8").write(text)
            print(f"  → 寫入 {os.path.relpath(out, ROOT)}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
