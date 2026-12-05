#!/usr/bin/env python3
"""產生 wiki/來源對照表.md：每頁來源頁（src-…）對應的原始檔名、網址、被哪些頁面引用。
分成「你提供的」（provided_by: user，多數來自 inbox/）和「查證時我找的」（claude-verify）。
用法：python3 scripts/build_source_map.py   （生成的檔案不手改）
"""
import os, sys, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wikilib import load_pages, ROOT

pages, _, _ = load_pages()
srcs = sorted((p for p in pages if p.type == "source"), key=lambda p: p.id or "")
cell = lambda s: str(s if s is not None else "").replace("|", "／").replace("\n", " ")
def rawlink(p):
    """inbox 剪藏用 wikilink 連過去，Obsidian 的 inbox 檔就會有反向連結（inbox 本身唯讀，不改它）。"""
    r = str(p.get("raw") or "")
    if r.startswith("inbox/") and r.endswith(".md"):
        return f"[[{r[:-3]}]]"   # 表格裡不能用 [[路徑|別名]]：| 會被當成欄位分隔
    return cell(r)
used = lambda p: "、".join(f"[[{u}]]" for u in (p.get("used_by") or []))

mine = [p for p in srcs if p.get("provided_by") == "user"]
verify = [p for p in srcs if p.get("provided_by") != "user"]
out = ["---", "type: checklist", "id: checklist-source-map", "name: 來源對照表",
       f"updated: {datetime.date.today().isoformat()}", "---", "",
       "# 來源對照表", "",
       "來源頁的檔名固定是 `src-<英文簡稱>`（`rules/pages.md`），看不出原本的檔名；這張表把它對回原始檔。"
       "由 `scripts/build_source_map.py` 產生，不要手改。", "",
       f"- 你提供的：{len(mine)} 頁（其中 inbox 剪藏 {sum(str(p.get('raw') or '').startswith('inbox/') for p in mine)} 頁）",
       f"- 查證時我找的（claude-verify）：{len(verify)} 頁", "",
       "## 你提供的來源", "",
       "| 來源頁 | 原始檔（inbox／raw） | 網址 | 被哪些頁面引用 |", "|---|---|---|---|"]
for p in mine:
    out.append(f"| [[{p.id}]] | {rawlink(p)} | {cell(p.get('url'))} | {used(p)} |")
out += ["", "## 查證時我找的來源", "", "| 來源頁 | 名稱 | 網址 | 被哪些頁面引用 |", "|---|---|---|---|"]
for p in verify:
    out.append(f"| [[{p.id}]] | {cell(p.get('name'))} | {cell(p.get('url'))} | {used(p)} |")
open(os.path.join(ROOT, "wiki", "來源對照表.md"), "w", encoding="utf-8").write("\n".join(out) + "\n")
print(f"已產生 wiki/來源對照表.md：你提供 {len(mine)}、查證 {len(verify)}")
