// 導覽列：畫面窄的時候（860px 以下）收成「☰ 選單」按鈕，按了才展開連結。每一頁都載入這支。
// 先有 JS 才把導覽列標成 .js 並隱藏連結；沒有 JS 時連結照常全部顯示，不會點不到。
const nav = document.querySelector('.nav');
const wrap = nav?.querySelector('.wrap');
if (nav && wrap) {
  nav.classList.add('js');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nav-toggle';
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<span class="nav-ico" aria-hidden="true">☰</span><span class="nav-label">選單</span>';
  btn.setAttribute('aria-label', '開啟選單');
  wrap.insertBefore(btn, wrap.querySelector('a.link'));   // 放在站名後面、第一個連結前面

  const setOpen = (open) => {
    nav.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? '關閉選單' : '開啟選單');
    btn.querySelector('.nav-ico').textContent = open ? '✕' : '☰';
    btn.querySelector('.nav-label').textContent = open ? '關閉' : '選單';
  };
  btn.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
  // 點選單以外的地方、按 Esc、點了連結、畫面變寬，都收起來
  document.addEventListener('click', (e) => { if (!nav.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); btn.focus(); } });
  wrap.addEventListener('click', (e) => { if (e.target.closest('a.link')) setOpen(false); });
  window.matchMedia('(min-width: 861px)').addEventListener('change', (e) => { if (e.matches) setOpen(false); });
}
