#!/usr/bin/env python3
"""產生 wiki/index.md、區域頁與國家頁的清單、各頁的「附近景點與交通」。

用法：python3 scripts/build_index.py
只改 <!-- auto:start --> 與 <!-- auto:end --> 之間的內容，以及整份 wiki/index.md。
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wikilib import load_pages, route_text, WIKI

pages, by_id, by_name = load_pages()
routes = [p for p in pages if p.type == "route"]
link = lambda i: f"[[{by_id[i].name}]]" if i in by_id else f"`{i}`（找不到頁面）"
LISTED = ("spot", "restaurant", "cafe", "event")
changed = []


def route_lines(pid):
    out = []
    for r in sorted(routes, key=lambda r: (r.get("duration_min") is None, r.get("duration_min") or 0)):
        if r.get("from") == pid:
            out.append(f"- 到 {link(r.get('to'))}：{route_text(r.fm)}")
        elif r.get("to") == pid:
            out.append(f"- 從 {link(r.get('from'))}：{route_text(r.fm)}")
    return out


# 1. 景點、餐飲、活動、車站：附近景點與交通
for p in pages:
    if p.type in LISTED or p.type == "station":
        lines = []
        st = p.get("nearest_station")
        if p.type in LISTED:
            lines.append(f"最近車站：{link(st)}" if st else "最近車站：待查")
        lines += route_lines(p.id) or ["（還沒有路段資料）"]
        if p.set_auto("\n".join(lines)):
            changed.append(p.rel)

# 2. 住宿地區：轉乘站出發的路段
for p in pages:
    if p.type == "stay_area":
        lines = []
        for h in p.get("hub_station") or []:
            rl = [l for l in route_lines(h) if l.startswith("- 到")]
            lines.append(f"**{link(h)}**")
            lines += rl or ["- （還沒有從這站出發的路段，見 rules/transport.md）"]
        if p.set_auto("\n".join(lines)):
            changed.append(p.rel)

# 3. 區域頁、國家頁
GROUPS = [("spot", "景點"), ("restaurant", "餐廳"), ("cafe", "咖啡廳甜點"), ("event", "活動")]
def item(x):
    tag = x.get("status") + ("，推薦" if x.get("origin") == "suggested" else "")
    return f"- [[{x.name}]] — {x.get('summary') or '（缺 summary）'}（{tag}）"

regions = [p for p in pages if p.type == "region"]
for rg in regions:
    lines = []
    for t, label in GROUPS:
        items = [x for x in pages if x.type == t and x.get("region") == rg.name]
        lines.append(f"### {label}")
        lines += [item(x) for x in items] or ["（目前沒有）"]
        lines.append("")
    if rg.set_auto("\n".join(lines)):
        changed.append(rg.rel)
for c in pages:
    if c.type == "country":
        rl = [f"- [[{r.name}]]" for r in regions if r.get("country") == c.get("name")]
        if c.set_auto("\n".join(rl)):
            changed.append(c.rel)

# 4. index.md
count = lambda t: sum(p.type == t for p in pages)
src = [p for p in pages if p.type == "source"]
n_user = sum(p.get("provided_by") == "user" for p in src)
out = ["# 旅遊景點 Wiki 目錄", "",
       "> 由 `scripts/build_index.py` 自動產生，不要手改。格式：`[[頁面]]` — 一句話摘要（狀態）", "",
       f"> 目前共 {count('spot')} 個景點、{count('restaurant')} 個餐廳、{count('cafe')} 個咖啡廳甜點、{count('event')} 個活動、"
       f"{count('station')} 個車站、{count('route')} 筆路段、{count('stay_area')} 個住宿地區、{count('concept')} 個概念頁、"
       f"{len(src)} 個來源（使用者提供 {n_user} 個、Claude 查證用 {len(src) - n_user} 個）。", "",
       "## 國家／區域／景點", ""]
for c in [p for p in pages if p.type == "country"]:
    out += [f"### {c.name}", f"- [[{c.name}]] — 國家頁", ""]
    for rg in [r for r in regions if r.get("country") == c.get("name")]:
        out += [f"#### {rg.name}", f"- [[{rg.name}]] — 區域頁"]
        for t, label in GROUPS:
            items = [x for x in pages if x.type == t and x.get("region") == rg.name]
            if items:
                if t != "spot":
                    out += ["", f"##### {label}"]
                out += [item(x) for x in items]
        out.append("")
out += ["## 交通", "", "### 車站"]
for s in [p for p in pages if p.type == "station"]:
    out.append(f"- [[{s.name}]] — {'、'.join(s.get('lines') or [])}{'（轉乘站）' if s.get('is_hub') else ''}")
out += ["", f"### 路段（{count('route')} 筆）", "路段頁在 `wiki/交通/路段/`，時間只存在那裡。", ""]
out += ["## 住宿地區", ""]
for s in [p for p in pages if p.type == "stay_area"]:
    out.append(f"- [[{s.name}]] — 適合：{'；'.join(s.get('suits') or []) or '（待補）'}")
out += ["", "## 待查證", "- [[待查證清單]] — 每個景點的官網狀態與還需查證的欄位（自動產生）", "",
        "## 概念（給初學者）"]
out += [f"- [[{p.name}]]" for p in pages if p.type == "concept"]
out += ["", f"## 來源（{len(src)} 個）", "- [[來源對照表]] — 每頁來源頁對應的原始檔名與網址（自動產生，`scripts/build_source_map.py`）"]
for p in src:
    who = "使用者提供" if p.get("provided_by") == "user" else "Claude 查證用"
    out.append(f"- [[{p.id}]] — {p.get('name')}（{who}，可靠度{p.get('reliability')}）")
out += ["", "## 行程", ""]
out += [f"- [[{p.name}]] — {p.get('days_count')} 天，{p.get('status')}" for p in pages if p.type == "trip"] or ["（目前沒有）"]
out.append("")
ip = os.path.join(WIKI, "index.md")
new = "\n".join(out)
if open(ip, encoding="utf-8").read() != new:
    open(ip, "w", encoding="utf-8").write(new)
    changed.append("wiki/index.md")

print(f"build_index：更新 {len(changed)} 個檔案")
for c in changed:
    print("  -", c)
