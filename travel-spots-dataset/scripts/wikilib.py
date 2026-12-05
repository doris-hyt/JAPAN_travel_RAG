"""共用：讀 settings.yaml 與 wiki 頁面。build_index.py、lint.py、build_todo.py 都用這裡。"""
import os, re, glob, yaml, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WIKI = os.path.join(ROOT, "wiki")
SETTINGS = yaml.safe_load(open(os.path.join(ROOT, "settings.yaml"), encoding="utf-8"))
AUTO_RE = re.compile(r"(<!-- auto:start[^>]*-->\n).*?(<!-- auto:end -->)", re.S)


class Page:
    def __init__(self, path):
        self.path = path
        self.rel = os.path.relpath(path, ROOT)
        self.name = os.path.basename(path)[:-3]
        self.text = open(path, encoding="utf-8").read()
        m = re.match(r"---\n(.*?)\n---\n", self.text, re.S)
        self.fm, self.yaml_error = {}, None
        if m:
            try:
                self.fm = yaml.safe_load(m.group(1)) or {}
            except yaml.YAMLError as e:
                self.yaml_error = str(e).splitlines()[0]
        self.type = self.fm.get("type")
        self.id = self.fm.get("id")

    def get(self, k, d=None):
        return self.fm.get(k, d)

    def set_auto(self, content):
        """把 auto 區塊換成 content；回傳是否有變。"""
        if not AUTO_RE.search(self.text):
            return False
        new = AUTO_RE.sub(lambda m: m.group(1) + content.rstrip() + ("\n" if content.strip() else "") + m.group(2), self.text, count=1)
        if new != self.text:
            open(self.path, "w", encoding="utf-8").write(new)
            self.text = new
            return True
        return False


def load_pages():
    pages = [Page(f) for f in sorted(glob.glob(os.path.join(WIKI, "**", "*.md"), recursive=True))]
    by_id = {p.id: p for p in pages if p.id}
    by_name = {p.name: p for p in pages}
    return pages, by_id, by_name


def as_date(v):
    if isinstance(v, datetime.date):
        return v
    try:
        return datetime.date.fromisoformat(str(v))
    except (TypeError, ValueError):
        return None


def route_text(r):
    """路段的一句人讀版：步行 13 分（Google 地圖實測，2026-11-10）。"""
    d = r.get("duration_min")
    t = f"{r.get('mode')} {d} 分" if d is not None else "時間待查"
    ev = str(r.get("evidence") or "無來源").split("（")[0]
    when = f"，{r.get('checked')}" if r.get("checked") else ""
    extra = f"；{r.get('note')}" if d is None and r.get("note") else ""
    far = "；距離較遠" if d is not None and d > SETTINGS["transport"]["far_note_over_min"] else ""
    return f"{t}（{ev}{when}{far}{extra}）"
