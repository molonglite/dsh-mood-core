// dsh-mood-core 右下角挂饰（浏览器端，纯 DOM，可拖动）
// 由宿主通过 webserver/index-inject 注入，不走 client bundle，改完热重载就生效。
;(function () {
  'use strict'
// dsh-mood-core · 右下角挂饰（纯 DOM，可拖动）
//
// 主人要的是「像那个小人一样显示在界面上，而且能拖」——不是塞在设置页里。
// 所以这一份独立于设置页：一个 fixed 的小人，拖到哪就记到哪（localStorage），
// 点一下换成表情，再点一下弹出面板看五维。

function 装挂饰() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (window.__moodCoreWidget) return
  window.__moodCoreWidget = true

  const B = '/dsh-mood-core'
  const 存键 = 'dsh-mood-core-widget-pos'
  function 读位置() {
    try {
      const raw = localStorage.getItem(存键)
      if (!raw) return null
      const o = JSON.parse(raw)
      const x = Number(o && o.x), y = Number(o && o.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null
      // 越界（或落在左上角外面）就当没存过，回右下角
      if (x < 0 || y < 0 || x > window.innerWidth - 60 || y > window.innerHeight - 60) return null
      return { x, y }
    } catch { return null }
  }
  try { if (localStorage.getItem(存键) && !读位置()) localStorage.removeItem(存键) } catch {}

  const 脸 = (键) => {
    if (键 === 'happy' || 键 === 'proud' || 键 === 'expect') return 'face-great.png'
    if (键 === 'relaxed' || 键 === 'curious' || 键 === 'focused') return 'face-good.png'
    if (键 === 'annoyed' || 键 === 'wronged' || 键 === 'lonely') return 'face-worry.png'
    if (键 === 'tired') return 'face-sad.png'
    return 'face-ok.png'
  }

  const css = `
.mc-wrap{position:fixed;right:18px;bottom:18px;z-index:99992;width:170px;cursor:grab;user-select:none;-webkit-user-drag:none}
.mc-wrap.dragging{cursor:grabbing}
.mc-img{width:170px;height:170px;object-fit:contain;display:block;pointer-events:none;filter:drop-shadow(0 6px 14px rgba(0,0,0,.35));transition:transform .12s}
.mc-wrap:hover .mc-img{transform:translateY(-2px)}
.mc-badge{position:absolute;right:2px;top:8px;font-size:11px;padding:1px 7px;border-radius:9px;background:rgba(28,30,34,.82);color:#e6e8ec;pointer-events:none;white-space:nowrap}
.mc-panel{position:absolute;right:0;bottom:calc(100% + 8px);width:268px;max-height:56vh;overflow:auto;background:#1b1c1f;color:#e8e8ea;border:1px solid rgba(128,128,128,.28);border-radius:12px;box-shadow:0 10px 34px rgba(0,0,0,.5);padding:12px;display:none;font:13px/1.6 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;cursor:auto}
.mc-panel.open{display:block}
.mc-head{font-size:16px;font-weight:700;margin-bottom:2px}
.mc-sub{color:#9aa0a6;font-size:12px;margin-bottom:8px}
.mc-row{display:flex;align-items:center;gap:8px;margin:5px 0}
.mc-lab{width:46px;flex:none;color:#9aa0a6;font-size:12px}
.mc-track{flex:1;height:7px;border-radius:4px;background:rgba(128,128,128,.2);overflow:hidden}
.mc-fill{display:block;height:100%}
.mc-val{width:30px;flex:none;text-align:right;color:#9aa0a6;font-size:12px;font-variant-numeric:tabular-nums}
.mc-moods{margin-top:8px;border-top:1px solid rgba(128,128,128,.16);padding-top:6px}
.mc-mood{display:flex;justify-content:space-between;font-size:12px;padding:2px 0;color:#c3c7cd}
.mc-tag{font-style:normal;font-size:11px;opacity:.55;margin-left:4px}
.mc-mood.cur{color:#7fb4ff;font-weight:600}
.mc-foot{margin-top:8px;color:#6f7580;font-size:11px}
`
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)

  const wrap = document.createElement('div')
  wrap.className = 'mc-wrap'
  wrap.title = '鱼梓的心情 · 拖我走 · 点我看看'

  const img = document.createElement('img')
  img.className = 'mc-img'
  img.src = B + '/face/feiyu.png'
  img.alt = '鱼梓'
  wrap.appendChild(img)

  const badge = document.createElement('div')
  badge.className = 'mc-badge'
  badge.textContent = '…'
  wrap.appendChild(badge)

  const panel = document.createElement('div')
  panel.className = 'mc-panel'
  wrap.appendChild(panel)

  // 拖动（动了算拖，没动算点）
  let 开 = false
  let 脸模式 = false
  let 数据 = null
  let 当前心情 = 'relaxed'

  const 画 = () => {
    if (!数据) return
    const st = 数据.状态
    当前心情 = st.当前
    badge.textContent = st.当前名
    img.src = B + '/face/' + (脸模式 ? 脸(st.当前) : 'feiyu.png')
    const 当前心情分 = () => {
      const 找 = (数据.心情 || []).find((m) => m.键 === st.当前)
      return 找 ? Number(找.分) || 0 : 0
    }
    const 条 = (名, 值, 色) =>
      `<div class="mc-row"><span class="mc-lab">${名}</span><div class="mc-track"><i class="mc-fill" style="width:${Math.max(0, Math.min(100, 值))}%;background:${色}"></i></div><span class="mc-val">${Math.round(值)}</span></div>`
    const 心情行 = (数据.心情 || [])
      .map((m) => `<div class="mc-mood${m.键 === st.当前 ? ' cur' : ''}"><span>${m.名}${m.键 === st.当前 ? ' ←' : ''}</span><span>${m.分}<em class="mc-tag">${m.档 || ''}</em></span></div>`)
      .join('')
    panel.innerHTML =
      `<div class="mc-head">当前心情 ${st.当前名} · ${st.当前档 || ''}（${Math.round(当前心情分())}）</div>` +
      `<div class="mc-sub">心情是上面四条维度算出来的结果 · 不念出来</div>` +
      条('疲倦', st.疲倦, '#d9a441') +
      条('想说话', st.想说话, '#3aa6b9') +
      条('亲近 ' + (st.亲近档 || ''), st.亲近, '#c56cf0') +
      条('闷气', st.闷气, '#c0392b') +
      `<div class="mc-moods">${心情行}</div>` +
      `<div class="mc-foot">点面板外或再点一次小人收起 · 参数去 设置 → 我的心情</div>`
  }

  const 拉 = async () => {
    try {
      const r = await fetch(B + '/state', { cache: 'no-store' })
      const j = await r.json()
      if (j && j.ok) {
        数据 = j
        画()
      }
    } catch {}
  }

  const 切面板 = (v) => {
    开 = v === undefined ? !开 : v
    panel.classList.toggle('open', 开)
    if (开) 拉()
  }

  let sx = 0
  let sy = 0
  let ox = 0
  let oy = 0
  let 动过 = false

  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    if (e.target !== img && e.target !== wrap) return
    sx = e.clientX
    sy = e.clientY
    const rect = wrap.getBoundingClientRect()
    ox = rect.left
    oy = rect.top
    动过 = false
    const onMove = (ev) => {
      const dx = ev.clientX - sx
      const dy = ev.clientY - sy
      if (!动过 && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        动过 = true
        wrap.classList.add('dragging')
      }
      if (动过) {
        const maxX = window.innerWidth - wrap.offsetWidth
        const maxY = window.innerHeight - wrap.offsetHeight
        wrap.style.left = Math.min(maxX, Math.max(0, ox + dx)) + 'px'
        wrap.style.top = Math.min(maxY, Math.max(0, oy + dy)) + 'px'
        wrap.style.right = 'auto'
        wrap.style.bottom = 'auto'
      }
    }
    const onUp = () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      wrap.classList.remove('dragging')
      if (!动过) {
        // 没拖 = 点：直接开关面板（表情本来就跟着心情自动变，不用手动换）
        切面板(!开)
      } else {
        try {
          const r2 = wrap.getBoundingClientRect()
          localStorage.setItem(存键, JSON.stringify({ x: r2.left, y: r2.top }))
        } catch {}
        if (开) 切面板(true)
      }
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    e.preventDefault()
  })

  // 拖过就恢复位置
  try {
    const 存过 = localStorage.getItem(存键)
    if (存过) {
      const p = JSON.parse(存过)
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        wrap.style.left = Math.max(0, Math.min(window.innerWidth - 170, p.x)) + 'px'
        wrap.style.top = Math.max(0, Math.min(window.innerHeight - 170, p.y)) + 'px'
        wrap.style.right = 'auto'
        wrap.style.bottom = 'auto'
      }
    }
  } catch {}

  document.body.appendChild(wrap)
  拉()
  setInterval(() => {
    if (开) 拉()
  }, 5000)
}

function 卸挂饰() {
  if (typeof document === 'undefined') return
  const el = document.querySelector('.mc-wrap')
  if (el) el.remove()
  window.__moodCoreWidget = false
}

  装挂饰()
})()