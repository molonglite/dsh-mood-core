// dsh-mood-core · 网页半边
//
// 只干一件事：在 DSH 设置左侧栏加一项「我的心情」，把五条维度画成条、
// 十种心情排个行，外加旋转的开关和几个参数。
//
// ⚠ 这里不碰会话、不算数值，只往宿主那两条 /dsh-mood-core/* 路由读写。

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

  const 脸 = (键) => {
    if (键 === 'happy' || 键 === 'proud' || 键 === 'expect') return 'face-great.png'
    if (键 === 'relaxed' || 键 === 'curious' || 键 === 'focused') return 'face-good.png'
    if (键 === 'annoyed' || 键 === 'wronged' || 键 === 'lonely') return 'face-worry.png'
    if (键 === 'tired') return 'face-sad.png'
    return 'face-ok.png'
  }

  const css = `
.mc-wrap{position:fixed;right:18px;bottom:18px;z-index:99989;width:170px;cursor:grab;user-select:none;-webkit-user-drag:none}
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
    const 条 = (名, 值, 色) =>
      `<div class="mc-row"><span class="mc-lab">${名}</span><div class="mc-track"><i class="mc-fill" style="width:${Math.max(0, Math.min(100, 值))}%;background:${色}"></i></div><span class="mc-val">${Math.round(值)}</span></div>`
    const 心情行 = (数据.心情 || [])
      .map((m) => `<div class="mc-mood${m.键 === st.当前 ? ' cur' : ''}"><span>${m.名}${m.键 === st.当前 ? ' ←' : ''}</span><span>${m.分}</span></div>`)
      .join('')
    panel.innerHTML =
      `<div class="mc-head">${st.当前名}</div>` +
      `<div class="mc-sub">这是我自己心里的感受，不念出来</div>` +
      条('疲倦', st.疲倦, '#d9a441') +
      条('想说话', st.想说话, '#3aa6b9') +
      条('亲近', st.亲近, '#c56cf0') +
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
        // 没拖 = 点：先换脸，再点就开面板
        if (!开) {
          脸模式 = !脸模式
          画()
        } else {
          切面板(false)
        }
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

window.__ModuleLoader__.load({
  id: 'dsh-mood-core',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const inject = ['slots']

    const B = '/dsh-mood-core'
    const get = (p) => fetch(B + p, { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
    const post = (p, body) =>
      fetch(B + p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
        .then((r) => r.json())
        .catch(() => null)

    const h = React.createElement

    const S = {
      wrap: {
        padding: '12px 14px 24px',
        fontSize: 13,
        lineHeight: 1.7,
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.92))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.08))',
        borderRadius: 12,
      },
      h: { fontSize: 14, fontWeight: 600, margin: '16px 0 8px' },
      dim: { opacity: 0.62, fontSize: 12 },
      card: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1))',
        borderRadius: 8,
        padding: '10px 12px',
        marginBottom: 10,
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
      },
      row: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 },
      lab: { minWidth: 68, fontSize: 12.5, opacity: 0.85 },
      num: { width: 52, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: 12.5 },
      track: { flex: 1, height: 8, borderRadius: 4, background: 'rgba(127,127,127,.18)', overflow: 'hidden' },
      bar: (pct, 色) => ({ width: Math.max(0, Math.min(100, pct)) + '%', height: '100%', background: 色 }),
      input: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.15))',
        borderRadius: 6,
        padding: '3px 8px',
        fontSize: 12.5,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'inherit',
      },
      按钮: (主) => ({
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.15))',
        borderRadius: 6,
        padding: '4px 12px',
        fontSize: 12.5,
        cursor: 'pointer',
        background: 主 ? 'var(--dsw-alias-brand-primary, #4b7bec)' : 'transparent',
        color: 主 ? '#fff' : 'inherit',
      }),
    }

    const 色 = {
      疲倦: '#d9a441',
      想说话: '#3aa6b9',
      亲近: '#c56cf0',
      闷气: '#c0392b',
    }

    function 当前心情分(st) {
  const 表 = (st && st.心情分) || (st && st.心情) || null
  if (!表) return 0
  if (Array.isArray(表)) {
    const 找 = 表.find((m) => m && m.键 === st.当前)
    return 找 ? Number(找.分) || 0 : 0
  }
  return Number(表[st.当前]) || 0
}

function 条(名, 值) {
      return h(
        'div',
        { style: S.row, key: 名 },
        h('span', { style: S.lab }, 名),
        h('div', { style: S.track }, h('div', { style: S.bar(值, 色[名] || '#888') })),
        h('span', { style: S.num }, String(值)),
      )
    }

    // 心情 → 那张脸
    const 脸 = (键) => {
      if (键 === 'happy' || 键 === 'proud' || 键 === 'expect') return 'face-great.png'
      if (键 === 'relaxed' || 键 === 'curious' || 键 === 'focused') return 'face-good.png'
      if (键 === 'annoyed' || 键 === 'wronged' || 键 === 'lonely') return 'face-worry.png'
      if (键 === 'tired') return 'face-sad.png'
      return 'face-ok.png'
    }

    function Section() {
      const [数据, 设数据] = React.useState(null)
      const [错, 设错] = React.useState('')
      const [忙, 设忙] = React.useState(false)
      const [脏, 设脏] = React.useState(false)
      const [草, 设草] = React.useState(null)
      const [看小人, 设看小人] = React.useState(false)

      const 拉 = async () => {
        const r = await get('/state')
        if (!r || !r.ok) {
          设错((r && r.说) || '拿不到状态')
          return
        }
        设错('')
        设数据(r)
        设草(r.配置)
        设脏(false)
      }

      React.useEffect(() => {
        拉()
        const t = setInterval(拉, 5000)
        return () => clearInterval(t)
      }, [])

      const 改 = (k, v) => {
        设草((c) => ({ ...(c || {}), [k]: v }))
        设脏(true)
      }

      const 存 = async () => {
        设忙(true)
        await post('/config', 草 || {})
        设忙(false)
        await 拉()
      }

      if (错 && !数据) {
        return h('div', { style: S.wrap }, h('div', { style: { color: '#c0392b' } }, '⚠ ' + 错))
      }
      if (!数据) return h('div', { style: S.wrap }, h('span', { style: S.dim }, '读取中…'))

      const st = 数据.状态
      const 表 = 数据.心情 || []

      return h(
        'div',
        { style: S.wrap },

        // —— 小人：点一下就切到「看脸」模式，脸跟着当前心情换 ——
        h(
          'div',
          {
            style: {
              display: 'flex',
              gap: 14,
              alignItems: 'center',
              marginBottom: 10,
              padding: '8px 10px',
              border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1))',
              borderRadius: 10,
            },
          },
          h('img', {
            src: B + '/face/' + (看小人 ? 脸(st.当前) : 'feiyu.png'),
            alt: '鱼梓',
            onClick: () => 设看小人((v) => !v),
            title: 看小人 ? '点一下收起来' : '点我看看现在什么表情',
            style: {
              width: 88,
              height: 88,
              objectFit: 'cover',
              borderRadius: 8,
              cursor: 'pointer',
              background: 'rgba(127,127,127,.06)',
              transition: 'transform .15s',
            },
          }),
          h(
            'div',
            { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { fontSize: 15, fontWeight: 700 } }, '此刻：' + st.当前名),
            h(
              'div',
              { style: S.dim },
              看小人
                ? '这张脸就是我现在的心情。再点一下小人收起来。'
                : '点一下小人，看我现在是什么表情。',
            ),
            h(
              'div',
              { style: { ...S.dim, marginTop: 2 } },
              '更新于 ' + new Date(st.上次更新 || Date.now()).toLocaleTimeString('zh-CN'),
            ),
          ),
        ),

        h('div', { style: S.h }, '四条维度（心情是它们算出来的结果）'),
        h(
          'div',
          { style: S.card },
          条('疲倦', st.疲倦),
          条('想说话', st.想说话),
          条('亲近', st.亲近),
          条('闷气', st.闷气),
        ),

        h('div', { style: S.h }, '十种心情（当前那个带箭头）'),
        h(
          'div',
          { style: S.card },
          表.map((m) =>
            h(
              'div',
              { style: S.row, key: m.键 },
              h('span', { style: { ...S.lab, minWidth: 90 } }, m.名 + (m.键 === st.当前 ? ' ←' : '')),
              h(
                'div',
                { style: S.track },
                h('div', { style: S.bar((m.分 / 100) * 100, m.键 === st.当前 ? '#4b7bec' : 'rgba(120,120,120,.55)') }),
              ),
              h('span', { style: S.num }, String(m.分)),
            ),
          ),
        ),

        h('div', { style: S.h }, '参数'),
        h(
          'div',
          { style: S.card },
          h(
            'label',
            { style: { ...S.row, cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: !!(草 && 草.enabled),
              onChange: (e) => 改('enabled', e.target.checked),
            }),
            h('span', {}, '启用（关掉之后系统提示词里就没有这一段了）'),
          ),
          h(
            'div',
            { style: S.row },
            h('span', { style: S.lab }, '回落间隔'),
            h('input', {
              style: S.input,
              type: 'number',
              min: 1,
              max: 180,
              value: (草 && 草.回落分钟) || 15,
              onChange: (e) => 改('回落分钟', Number(e.target.value)),
            }),
            h('span', { style: S.dim }, '分钟一次，每次往基线靠 6%'),
          ),
          h(
            'div',
            { style: S.row },
            h('span', { style: S.lab }, '切换门槛'),
            h('input', {
              style: S.input,
              type: 'number',
              min: 0,
              max: 50,
              value: (草 && 草.切换分数差) || 5,
              onChange: (e) => 改('切换分数差', Number(e.target.value)),
            }),
            h('span', { style: S.dim }, '分，新心情要超出当前这么多才换'),
          ),
          h(
            'div',
            { style: S.row },
            h('span', { style: S.lab }, '切换冷却'),
            h('input', {
              style: S.input,
              type: 'number',
              min: 1,
              max: 240,
              value: (草 && 草.切换最短间隔分钟) || 15,
              onChange: (e) => 改('切换最短间隔分钟', Number(e.target.value)),
            }),
            h('span', { style: S.dim }, '分钟，两次切换之间至少隔这么久'),
          ),
        ),

        h('div', { style: S.h }, '现在会注入什么'),
        h(
          'div',
          { style: { ...S.card, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12 } },
          数据.注入文本 || '（已关闭）',
        ),

        脏
          ? h(
              'div',
              { style: { display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 } },
              h('span', { style: { fontWeight: 600, color: '#c0392b' } }, '⚠ 有改动还没保存'),
              h('button', { style: S.按钮(true), onClick: 存, disabled: 忙 }, 忙 ? '保存中…' : '保存'),
              h('button', { style: S.按钮(false), onClick: 拉 }, '放弃'),
            )
          : null,
      )
    }

    // 聊天框右边那个「工作 / 聊天」小按钮。
    // 状态存在宿主配置里（工作模式），按钮只是读写 /dsh-mood-core/mode。
    function 模式按钮() {
      const [工作, 设工作] = React.useState(false)
      const [忙, 设忙] = React.useState(false)
      const 拉 = React.useCallback(async () => {
        try {
          const r = await fetch('/dsh-mood-core/mode', { cache: 'no-store' })
          const j = await r.json()
          if (j && j.ok) 设工作(!!j.工作模式)
        } catch {}
      }, [])
      React.useEffect(() => {
        拉()
        const t = setInterval(拉, 3000)
        return () => clearInterval(t)
      }, [拉])
      const 切 = async () => {
        设忙(true)
        try {
          const r = await fetch('/dsh-mood-core/mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ 工作模式: !工作 }),
          })
          const j = await r.json()
          if (j && j.ok) 设工作(!!j.工作模式)
        } catch {}
        设忙(false)
      }
      return h(
        'button',
        {
          type: 'button',
          onClick: 切,
          disabled: 忙,
          title: 工作 ? '工作模式：心情揣着不掺和' : '聊天模式：心情照常',
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            height: 26,
            padding: '0 9px',
            borderRadius: 13,
            border: '1px solid ' + (工作 ? 'rgba(80,150,255,.55)' : 'rgba(128,128,128,.35)'),
            background: 工作 ? 'rgba(80,150,255,.18)' : 'transparent',
            color: 'inherit',
            fontSize: 12,
            lineHeight: 1,
            cursor: 忙 ? 'default' : 'pointer',
            opacity: 忙 ? 0.6 : 1,
          },
        },
        工作 ? '💼 工作' : '🌙 聊天',
      )
    }

    function apply(ctx) {
      // 挂饰由宿主注入 assets/widget.js，这里只管设置页 + 聊天框按钮
      const slots = ctx.get('slots')
      if (slots === undefined) return
      slots.inject('settings.section', () =>
        slots.register(
          { name: 'settings.section', id: 'mood-core', order: 54, label: () => '我的心情' },
          Section,
        ),
      )
      slots.inject('conversation.input.right', () =>
        slots.register(
          { name: 'conversation.input.right', id: 'mood-core-mode', order: 60 },
          模式按钮,
        ),
      )
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})