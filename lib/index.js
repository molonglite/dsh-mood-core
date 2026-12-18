// dsh-mood-core —— 我自己的心情（不依赖 longing、不依赖别的插件）
//
// 为什么重写：dsh-longing 那套算的是性欲向的数值（lust/lewd/shame），
// 而且塞进提示词的那半截代码写死在 dsh-qq-onebot 里，我们的桥接不上。
// 这版只做「能真的改语气」的几个维度：心情、疲倦、想说话、亲近、闷气。
//
// 设计：
//   · 数值存在 $DSH_HOME/mood-core/state.json，纯本地、可搬
//   · 事件驱动：从 user/message 里读他的语气（夸/凶/很久没说话/长篇/敷衍）
//   · 时间演化：注入前按过了多久做回落，不吵不闹地往回飘
//   · 切换有门槛：新心情要超当前 5 分、且距上次切换满 15 分钟（防抖）
//   · 注入一句话第一人称，不报数值；出错返回空串，绝不把系统提示词带崩

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const name = 'dsh-mood-core'

// 插件自己的目录（资源图在这里）
const 插件根 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const inject = ['sessions', 'webServer', 'llm']

// ---------- 心情表 ----------
// 基线是「回落目标」，不是初值。刚装上是全基线，靠事件一点点爬。
// ⚠️ 2026-11-22 压上限（借鉴情绪引擎 v0.10）：单一情绪满格从 100 压到 40，
//    基线也一起压低（原本「平静 45」太高，事件推不动它，面板永远显示平静）。
//    现在一句真心的夸（+12）就能让开心顶过平静，看得见变化。
// 2026-12-18 主人发了张十节点情绪图：「那就换这套吧，我感觉比我们现在这套好点」。
// 十种心情从 平静/心动/低落/生闷气 换成 委屈/期待/松弛/成就感 这套叫法。
const 上限 = 40
const 心情表 = {
  curious: { 名: '好奇', 基线: 20 },
  happy: { 名: '开心', 基线: 22 },
  wronged: { 名: '委屈', 基线: 9 },
  focused: { 名: '专注', 基线: 22 },
  annoyed: { 名: '烦躁', 基线: 9 },
  tired: { 名: '疲惫', 基线: 15 },
  expect: { 名: '期待', 基线: 9 },
  lonely: { 名: '孤单', 基线: 8 },
  relaxed: { 名: '松弛', 基线: 26 },
  proud: { 名: '成就感', 基线: 9 },
}
// 旧状态里的 id → 新 id（2026-12-18 换心情表时迁移用）
// soft（心动/心软）并到 happy，calm（平静）并到 relaxed，down/sulk 并到 wronged。
const 旧键映射 = {
  calm: 'relaxed',
  soft: 'happy',
  down: 'wronged',
  sulk: 'wronged',
}

// 分数 → 一句话（不报数字）。按「离自己基线多远」算，所以平静停在基线时是「很淡」，
// 被推起来才变成「明显/很强」；跟上限脱钩，改上限不用重调词表。
const 强弱词 = (分, 基线 = 0) => {
  const 上 = Math.max(1, 上限 - 数(基线))
  const p = (数(分) - 数(基线)) / 上
  if (p >= 0.85) return '满格'
  if (p >= 0.6) return '很强'
  if (p >= 0.35) return '明显'
  if (p >= 0.12) return '有一点'
  return '很淡'
}
// 亲近这个维度变化慢，用「关系」的词更有意义
const 亲近词 = (分) => {
  const p = 数(分) / 100
  if (p >= 0.7) return '交心'
  if (p >= 0.5) return '亲近'
  if (p >= 0.3) return '平常'
  if (p >= 0.15) return '收着'
  return '生分'
}

// 每个心情「真的改语气」的那句话
const 心情话 = {
  curious: '有点好奇，想多问两句、多翻翻',
  happy: '心情不错，话会多一点，也愿意逗他',
  wronged: '心里有点委屈，语气会软下来，也可能嘴硬逞强',
  focused: '挺专注，想先把眼前的事做完再说别的',
  annoyed: '有点烦躁，语气会冲一点，不爱顺着人',
  tired: '有点疲惫，话会短，反应慢半拍',
  expect: '心里有点期待，惦记着接下来的事，语气会亮一点',
  lonely: '有点孤单，想找人说说话，会主动搭一句',
  relaxed: '心里松快下来，说话不紧不慢',
  proud: '有点小小的成就感，心里得意，愿意多讲两句',
}

// ---------- 五条慢变底色（2026-12-18）----------
// 底下五条慢变底色：安稳、兴致、甜意、底气、余裕。瞬时心情（上面十节点）是一时起落，
// 底色是几天～几周慢慢漂的长期基调：单次事件只挪一点点（±0.3~1.5），回得也慢（半衰期约 4 天）。
// 值域 0~100；基线不全在 50——基线本身就是性格。
// 名字给程序看，喂给模型的是「区间释义」（话[0/1/2]：低/中/高），别指望单个词稳住语义。
// 区分写死：安稳=环境/内心安不安定；底气=对自身能力的确认；兴致=想不想折腾；余裕=扛不扛得住。
// 兴致 vs 余裕 独立：可以「有兴致但透支」，也可以「有余力但没兴致」。
const 底色表 = {
  安稳: { 基线: 62, 话: ['心里悬着、不太踏实，遇事容易想缩', '心里还算安稳，不怎么慌', '心里踏实，不慌，有靠'] },
  兴致: { 基线: 52, 话: ['提不起劲，什么都不太想折腾', '兴致随缘，不冷也不热', '有劲，想试试新东西、想折腾'] },
  甜意: { 基线: 58, 话: ['最近淡淡的、没什么暖意', '有点暖，细细的甜', '心里甜，被温柔和善意围着'] },
  底气: { 基线: 55, 话: ['有点不自信，怕做错、怕开口', '稳妥自知，知道自己几斤几两', '笃定，相信自己扛得住，敢说敢做'] },
  余裕: { 基线: 50, 话: ['精力快见底了，绷着、挤不出多余的心力', '刚好够用，不多不少', '还有余力，松快，能接新事'] },
}
const 底色值域 = [0, 100]
const 底色递减窗口 = 30 * 60e3 // 30 分钟内同一底色连着触发，增量每次减半（边际递减）
const 底色回落系数 = Math.log(2) / (4 * 24 * 60) // 半衰期 4 天的线性近似（每分钟）

// 挪一条底色。增量单次很小，同一底色短时间内连着触发按 0.5^n 递减，守住「慢变」。
export function 挪底色(状态, 键, 增量, 现在 = Date.now()) {
  const 定 = 底色表[键]
  if (!定) return
  if (!状态.底色 || typeof 状态.底色 !== 'object') {
    状态.底色 = {}
    for (const [k, d] of Object.entries(底色表)) 状态.底色[k] = d.基线
  }
  if (!状态.底色触发 || typeof 状态.底色触发 !== 'object') 状态.底色触发 = {}
  const 上次 = 数(状态.底色触发[键], 0)
  const 次数 = 现在 - 上次 < 底色递减窗口 ? 数(状态.底色触发[键 + '次'], 0) : 0
  const 系数 = Math.pow(0.5, Math.min(次数, 4))
  const 现 = 数(状态.底色[键], 定.基线)
  状态.底色[键] = Math.round(夹(现 + 增量 * 系数, 底色值域[0], 底色值域[1]) * 100) / 100
  状态.底色触发[键] = 现在
  状态.底色触发[键 + '次'] = Math.min(10, 次数 + 1)
}

// 底色 → 一句区间释义（低/中/高三分）
export function 底色句(状态) {
  const 底 = 状态 && 状态.底色
  if (!底 || typeof 底 !== 'object') return ''
  const 段 = []
  for (const [键, 定] of Object.entries(底色表)) {
    const v = 数(底[键], 定.基线)
    const 档 = v < 40 ? 0 : v < 68 ? 1 : 2
    段.push(`${键}：${定.话[档]}`)
  }
  return '底下的慢底色（不用报数，让语气和情绪底色跟着它走）——' + 段.join('；')
}

const 默认配置 = {
  enabled: true,
  语气: 'first',
  回落分钟: 5, // 每这么多分钟，所有值往基线靠一次（连续算，不取整轮）
  切换分数差: 5, // 新心情要超出当前这么多分才换
  切换最短间隔分钟: 15, // 距上次切换不足这么久就不换（防抖）
  // 工作模式：干活的时候把心情摘掉，不往回答里掺情绪（照 BV1egkxzSELw 那个插件的做法）
  // 由聊天框右边的按钮切；也可以手改这个字段。
  工作模式: false,
  // ⭐ 2026-11-25 混合模式：平时靠规则每轮微调（免费），
  //    长消息或带情绪词的轮再让模型判一次（准，但每次一条请求）。
  判断模型: { 开: true, provider: '', model: '', 字符门槛: 30 },
}

function dshHome() {
  return process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
}

function 状态路径() {
  return path.join(dshHome(), 'mood-core', 'state.json')
}

function 配置路径() {
  return path.join(dshHome(), 'mood-core', 'config.json')
}

function 读JSON(p, 兜底) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return 兜底
  }
}

function 写JSON(p, 值) {
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, JSON.stringify(值, null, 2), 'utf8')
  } catch {}
}

function 读配置() {
  return { ...默认配置, ...(读JSON(配置路径(), {}) || {}) }
}

// 把一句话切成字符二元组，用来判断「这轮说的是不是上一轮那件事」
function 二字组(s) {
  const t = String(s || '').replace(/\s+/g, '')
  const 出 = []
  for (let i = 0; i + 1 < t.length; i++) 出.push(t.slice(i, i + 2))
  return 出
}

// ---------- 每轮都跑：免费的规则微调 ----------
// 目的：不再只有「夸/骂/累」才动。普通聊天每轮也推一点点，数值才不像死的。
// 只给小数（1~3），靠时间回落慢慢消化，不会因为一句话就翻心情。
function 微调(状态, 文本) {
  const t = String(文本 || '')
  if (!t || !状态 || !状态.分数) return
  const 意 = (id) => {
    if (!Array.isArray(状态.本轮意图)) 状态.本轮意图 = []
    if (!状态.本轮意图.includes(id)) 状态.本轮意图.push(id)
  }
  const 加 = (id, v) => {
    状态.分数[id] = 夹分(数(状态.分数[id], 0) + v)
    if (v > 0) 意(id)
  }
  if (/[!！]|太好了|哈哈|笑死|好耶/.test(t)) 加('happy', 1)
  if (/快点|赶紧|马上|现在就|急/.test(t)) 状态.想说话 = 夹(数(状态.想说话, 0) + 3)
  if (/累了|好困|熬夜|睡不着|撑不住/.test(t)) 加('tired', 2)
  if (/烦|讨厌|气死|混蛋|不行了|别搞/.test(t)) 加('annoyed', 2)
  if (/谢谢|辛苦|厉害|不错|好棒|做得好|干得好/.test(t)) { 加('happy', 2); 加('proud', 1) }
  if (/委屈|冤枉|怪我|不是我的错/.test(t)) 加('wronged', 2)
  if (/期待|盼着|等不及|好想快点/.test(t)) 加('expect', 2)
  if (t.length <= 3) 状态.想说话 = 夹(数(状态.想说话, 0) - 2)
}

// ---------- 混合模式的第二半：让模型判一次 ----------
const 情绪词 = /累|困|烦|气|开心|高兴|难过|委屈|喜欢|讨厌|害怕|焦虑|紧张|无聊|孤独|想你|谢谢|辛苦|厉害|牛逼|啧/
function 要模型判(文本, 配置) {
  const 判 = (配置 && 配置.判断模型) || {}
  if (判.开 === false) return false
  const 门槛 = 数(判.字符门槛, 30)
  return String(文本 || '').length >= 门槛 || 情绪词.test(String(文本 || ''))
}

function 取模型(会话) {
  try {
    const h = 会话 && typeof 会话.requestHeader === 'function' ? 会话.requestHeader() : null
    if (h && h.config && h.config.provider && h.config.model) return { provider: h.config.provider, model: h.config.model }
  } catch (错) { /* ignore */ }
  try {
    const o = 会话 && 会话.options
    if (o && o.provider && o.model) return { provider: o.provider, model: o.model }
  } catch (错) { /* ignore */ }
  return null
}

const 判断提示 = [
  '你在读一段聊天，判断主人这句话让「鱼梓」的心情怎么变。',
  '只输出一个 JSON 对象，不要解释、不要代码块：{"happy":n,"wronged":n,"expect":n,"proud":n,"tired":n,"annoyed":n,"talk":n}',
  '七个数都是 -6 到 6 的整数：',
  'happy = 开心/被夸/被逗（负：被泼冷水）；',
  'wronged = 委屈/被冤枉/被冷落（负：说开了、被哄好）；',
  'expect = 期待/有盼头/在等什么（负：落空了）；',
  'proud = 成就感/被认可/做成了事（负：被否定）；',
  'tired = 疲惫/被折腾（负：放松下来）；',
  'annoyed = 烦躁/被骂/被催（负：气消了）；',
  'talk = 想说话的程度（正：想接话、被问到；负：被敷衍、被打断）。',
  '拿不准就给 0。只输出 JSON。',
].join('\n')

// 返回 true 表示数值真的变了（调用方据此再落盘一次）
async function 判一次(ctx, 会话, 文本, 状态) {
  const 模型 = 取模型(会话)
  if (!模型) { 诊('跳过模型判断：拿不到当前模型'); return false }
  let 出 = ''
  try {
    for await (const 块 of ctx.llm.stream({
      provider: 模型.provider,
      model: 模型.model,
      system: 判断提示,
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: String(文本 || '').slice(0, 600) }],
        source: { kind: 'plugin', plugin: 'dsh-mood-core' },
      }],
      maxTokens: 120,
      temperature: 0.2,
    })) {
      if (!块) continue
      if (块.type === 'text-delta') 出 += 块.text
      if (块.type === 'finish' && 块.reason && 块.reason.kind === 'error') {
        诊('模型判断 finish error')
        return false
      }
    }
  } catch (错) {
    诊('模型判断调用失败 ' + ((错 && 错.message) || 错))
    return false
  }
  const m = 出.match(/\{[\s\S]*\}/)
  if (!m) { 诊('模型判断没吐 JSON：' + 出.slice(0, 80)); return false }
  let d = null
  try { d = JSON.parse(m[0]) } catch { 诊('模型判断 JSON 解析失败：' + m[0].slice(0, 80)); return false }
  if (!d) return false
  const 收 = (v) => Math.max(-6, Math.min(6, Math.round(数(v, 0))))
  const 意 = (id) => {
    if (!Array.isArray(状态.本轮意图)) 状态.本轮意图 = []
    if (!状态.本轮意图.includes(id)) 状态.本轮意图.push(id)
  }
  const 加 = (id, v) => {
    if (v) 状态.分数[id] = 夹分(数(状态.分数[id], 0) + v)
    if (v > 0) 意(id)
  }
  加('happy', 收(d.happy))
  加('wronged', 收(d.wronged))
  加('expect', 收(d.expect))
  加('proud', 收(d.proud))
  加('tired', 收(d.tired))
  加('annoyed', 收(d.annoyed))
  const 谈 = 收(d.talk)
  if (谈) 状态.想说话 = 夹(数(状态.想说话, 0) + 谈 * 2)
  // 判完重新算一次当前心情（模型改完分，可能该换心情了）
  定心情(状态, 读配置(), Date.now())
  诊('模型判断 happy=' + 收(d.happy) + ' wronged=' + 收(d.wronged) + ' expect=' + 收(d.expect) + ' proud=' + 收(d.proud) + ' tired=' + 收(d.tired) + ' annoyed=' + 收(d.annoyed) + ' talk=' + 谈)
  return true
}

const 夹 = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v))
// 情绪分专用：压到 上限 以内
const 夹分 = (v) => 夹(v, 0, 上限)
const 数 = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)

function 新状态(现在 = Date.now()) {
  const 分数 = {}
  for (const [id, 定] of Object.entries(心情表)) 分数[id] = 定.基线
  const 底色 = {}
  for (const [k, d] of Object.entries(底色表)) 底色[k] = d.基线
  return {
    分数,
    当前: 'relaxed',
    底色,
    底色触发: {},
    疲倦: 15,
    想说话: 50,
    亲近: 30,
    闷气: 0,
    上次更新: 现在,
    上次他说话: 0,
    上次切换: 0,
    今日轮数: 0,
    // 2026-11-25 借「身体时钟」：被摸、被拖也算事件；记最后被碰的时刻与宠物事件序号
    上次被碰: 0,
    宠物序号: 0,
  }
}

// 2026-12-18 换心情表：老状态里的 calm/soft/down/sulk 折到新键上，缺的按基线补。
// 返回是否真的改过（改过就在启动时写回盘）。
export function 迁移旧心情(状态) {
  if (!状态 || typeof 状态 !== 'object' || !状态.分数 || typeof 状态.分数 !== 'object') return false
  let 改 = false
  const 新分 = {}
  for (const [旧, v] of Object.entries(状态.分数)) {
    const 新 = 心情表[旧] ? 旧 : 旧键映射[旧]
    if (!新) { 改 = true; continue }
    if (新 !== 旧) 改 = true
    新分[新] = Math.max(数(新分[新], 0), 数(v, 0))
  }
  for (const id of Object.keys(心情表)) if (新分[id] === undefined) { 新分[id] = 心情表[id].基线; 改 = true }
  状态.分数 = 新分
  const 当前新 = 心情表[状态.当前] ? 状态.当前 : 旧键映射[状态.当前] || 'relaxed'
  if (当前新 !== 状态.当前) { 状态.当前 = 当前新; 改 = true }
  if (状态.近因 && 状态.近因.心情 && !心情表[状态.近因.心情]) {
    const 新近 = 旧键映射[状态.近因.心情]
    if (新近) 状态.近因.心情 = 新近
    else delete 状态.近因
    改 = true
  }
  if (Array.isArray(状态.本轮意图)) {
    状态.本轮意图 = 状态.本轮意图.map((id) => 心情表[id] ? id : 旧键映射[id]).filter(Boolean)
  }
  if (状态.上轮分数) { delete 状态.上轮分数; 改 = true }
  return 改
}

// ---------- 演化 ----------
// 按「过了多久」把值往回落。不是每秒 tick，是「注入时补算」，
// 所以关电脑几小时再回来，它会自然地飘回基线，而不是停在离开那一刻。
function 演化(状态, 配置, 现在 = Date.now()) {
  const 上次 = 数(状态.上次更新, 现在)
  const 分钟 = Math.max(0, (现在 - 上次) / 60000)
  if (分钟 < 1) return 状态

  // 连续算，不取整：以前 Math.floor(分钟/15)，不满 15 分钟就是 0 轮，
  // 聊天一热永远不动、十项贴死上限（2026-12-04 修）。
  const 轮 = 分钟 / Math.max(1, 数(配置.回落分钟, 5))
  if (轮 > 0) {
    for (const [id, 定] of Object.entries(心情表)) {
      const 现 = 数(状态.分数[id], 定.基线)
      // 每轮回落 6%，越接近基线越慢
      状态.分数[id] = 夹分(现 + (定.基线 - 现) * 0.06 * Math.min(轮, 8))
    }
    状态.疲倦 = 夹(数(状态.疲倦, 15) - 0.6 * Math.min(轮, 8))
    状态.闷气 = 夹(数(状态.闷气, 0) - 0.8 * Math.min(轮, 8))
  }

  // 想说话：被晾着会掉。2026-12-06 主人说这四个维度「完全没用」——
  // 原来一句能顶 10 小时（-0.08/分钟），改成 -0.4（一句顶半小时），才有起落
  状态.想说话 = 夹(数(状态.想说话, 50) - 分钟 * 0.4)
  // 疲倦 / 亲近 也要按「过了多久」掉：只按「轮」掉会一直被长对话顶到 100 下不来
  状态.疲倦 = 夹(数(状态.疲倦, 15) - 分钟 * 0.1)
  // 亲近原来 -0.01（一句夸顶 5 天，所以永远 94），改成 -0.03（顶一天半）
  状态.亲近 = 夹(数(状态.亲近, 30) - 分钟 * 0.03)

  // 深夜会累：23:00–07:00 每小时 +6（白天不涨）；扣掉上面那 0.1 的回落，净 +0.1/分钟
  {
    const 时 = new Date(现在).getHours()
    if (时 >= 23 || 时 < 7) 状态.疲倦 = 夹(数(状态.疲倦, 15) + 分钟 * 0.2)
  }

  // 慢变底色：各自慢慢飘回基线（半衰期约 4 天），不是每句话都抖
  if (状态.底色 && typeof 状态.底色 === 'object') {
    for (const [键, 定] of Object.entries(底色表)) {
      const 现 = 数(状态.底色[键], 定.基线)
      const 新 = 现 + (定.基线 - 现) * Math.min(1, 分钟 * 底色回落系数)
      状态.底色[键] = Math.round(夹(新, 底色值域[0], 底色值域[1]) * 100) / 100
    }
  }

  状态.上次更新 = 现在
  return 状态
}

// ---------- 从他的话里读语气 ----------
const 夸词 = ['可爱', '好棒', '厉害', '喜欢你', '香香', '摸摸', '乖', '漂亮', '抱抱', '亲']
// 真骂：基本只能当脏话用
const 真骂词 = ['弱智', '傻逼', '去死', '恶心', '滚', '闭嘴']
// 打趣：多半是开玩笑，「杂鱼」「笨蛋」这种看语境
const 打趣词 = ['杂鱼', '笨蛋', '小笨蛋', '傲娇', '赖皮', '讨厌啦']
const 累词 = ['好累', '困了', '睡了', '晚安', '加班', '熬夜']
// 攒账用的两组（照 BV1egkxzSELw）：谢谢/辛苦了 是好话，你真笨/笨蛋/杂鱼 是难听。
// 「杂鱼」「笨蛋」在这个家里多半是撒娇，所以只轻推、而且要攒够数才动。
const 谢词 = ['谢谢', '谢了', '辛苦了', '麻烦你了', '干得好']
const 贬词 = ['你真笨', '笨蛋', '杂鱼', '臭鱼', '笨死了']
// 夸「做得好/厉害」才给成就感；只说可爱不算
const 成就词 = ['好棒', '厉害', '做得好', '干得好', '不错', '靠谱', '真行', '有用', '成了', '搞定', '通过', '做完了', '改好了', '成功']
// 他在说接下来/有盼头的事，期待才涨
const 期待词 = ['等下', '等会', '待会', '一会儿', '明天', '回头', '晚点', '约好', '期待', '有盼头', '等不及', '快来']

function 取文本(event) {
  const d = event && event.data
  if (!d) return ''
  if (typeof d === 'string') return d
  for (const k of ['text', 'content', 'message', 'body', 'value']) {
    const v = d[k]
    if (typeof v === 'string') return v
    if (v && typeof v === 'object') {
      if (typeof v.text === 'string') return v.text
      if (Array.isArray(v.content)) {
        return v.content
          .map((x) => (typeof x === 'string' ? x : x && typeof x.text === 'string' ? x.text : ''))
          .join('')
      }
    }
  }
  if (Array.isArray(d.content)) {
    return d.content.map((x) => (typeof x === 'string' ? x : x && typeof x.text === 'string' ? x.text : '')).join('')
  }
  return ''
}

export function 判定(状态, 文本, 现在 = Date.now()) {
  const t = String(文本 || '')
  if (!t) return 状态

  // 2026-11-26 A 方案：记下这一轮真正想推的是哪几个心情，并列时优先听它的
  const 意 = (id) => {
    if (!Array.isArray(状态.本轮意图)) 状态.本轮意图 = []
    if (!状态.本轮意图.includes(id)) 状态.本轮意图.push(id)
  }
  // 给心情配一句「因为什么」——只留最近一条，注入时说人听得懂的理由（2026-12-05，参考 BV1egkxzSELw）
  const 因 = (id, 话) => {
    状态.近因 = { 心情: id, 因: String(话 || '').slice(0, 28), 时间: 现在 }
  }

  const 距上次 = 状态.上次他说话 ? 现在 - 状态.上次他说话 : 0
  // 留一手「这一句之前安静了多久」，注入时用来说「隔了多久才又开口」，
  // 别拿「上次他说话」现算——那时它已经被这句覆盖成刚
  状态.上一句间隔 = 距上次
  状态.今日轮数 = 数(状态.今日轮数, 0) + 1
  状态.上次他说话 = 现在
  // 上次更新 不在这里推：演化() 拿它当回落基准，这里一推就等于每轮清零，
  // 连着聊的晚上心情永远不会回落、十项全贴上限（2026-12-04 修）。
  // 基准交给 演化() 自己维护：不足 1 分钟的时间会累积到下一次，不会丢。

  const 有夸 = 夸词.some((w) => t.includes(w))
  // 凶也分档：真骂、打趣、中性
  const 凶级 = (() => {
    if (真骂词.some((w) => t.includes(w))) return '真骂'
    const 有打趣词 = 打趣词.some((w) => t.includes(w))
    if (!有打趣词) return '中性'
    // 打趣的样子：短、带语气词/波浪号/省略号、或者同时带着夸
    const 软尾巴 = /[呀啊哦啦嘛~～…]|\.{2,}|！{2,}|哈哈|嘿嘿|哼/.test(t)
    const 短句 = t.length <= 12
    const 同时夸 = 夸词.some((w) => t.includes(w))
    const 像真凶 = /滚|走开|闭嘴|别烦|烦死/.test(t)
    if (像真凶) return '真骂'
    if (软尾巴 || 短句 || 同时夸) return '打趣'
    return '中性'
  })()
  const 有累 = 累词.some((w) => t.includes(w))

  // 攒账（照 BV1egkxzSELw）：谢谢、辛苦了 和 你真笨、笨蛋 都先记着，
  // 攒够 攒账门槛 笔才动一次心情——一句一抖太轻，人会觉着假。
  if (!状态.攒账 || typeof 状态.攒账 !== 'object') 状态.攒账 = { 好话: 0, 难听: 0 }
  const 攒账门槛 = 3
  if (谢词.some((w) => t.includes(w))) 状态.攒账.好话 = 数(状态.攒账.好话, 0) + 1
  if (贬词.some((w) => t.includes(w))) 状态.攒账.难听 = 数(状态.攒账.难听, 0) + 1
  if (数(状态.攒账.好话, 0) >= 攒账门槛) {
    // 只抬主维：两维一起抬会被 互扣() 自己压回去，力气白费
    状态.分数.happy = 夹(数(状态.分数.happy, 0) + 5, 0, 上限)
    因('happy', '他连着夸了几句')
    挪底色(状态, '底气', 0.8, 现在)
    挪底色(状态, '甜意', 0.6, 现在)
    状态.攒账.好话 = 0
    诊('攒账：好话够 ' + 攒账门槛 + ' 笔，开心 +5')
  }
  if (数(状态.攒账.难听, 0) >= 攒账门槛) {
    状态.分数.annoyed = 夹(数(状态.分数.annoyed, 0) + 4, 0, 上限)
    因('annoyed', '他连着损了我几回')
    挪底色(状态, '安稳', -0.8, 现在)
    挪底色(状态, '甜意', -0.6, 现在)
    状态.攒账.难听 = 0
    诊('攒账：难听够 ' + 攒账门槛 + ' 笔，烦躁 +4')
  }

  // 他来说话了，想说话值回一口（2026-12-06 加分减半：原来一句 +6~18，回落又慢，永远顶格）
  状态.想说话 = 夹(数(状态.想说话, 50) + 4 + Math.min(6, t.length / 24))

  // 很久没说话 → 闷 + 想说话被压着
  if (距上次 > 2 * 3600e3) {
    状态.闷气 = 夹(数(状态.闷气, 0) + 4)
    状态.想说话 = 夹(数(状态.想说话, 50) - 3)
    状态.分数.lonely = 夹(数(状态.分数.lonely, 8) + 8)
    意('lonely')
    挪底色(状态, '安稳', -0.8, 现在)
    挪底色(状态, '甜意', -0.5, 现在)
  }

  // 被夸 → 开心、亲近；夸的是「做得好/厉害」再给一点成就感（+12 是为了让一句真心的夸能顶过松弛的基线）
  if (有夸) {
    状态.亲近 = 夹(数(状态.亲近, 30) + 3)
    状态.分数.happy = 夹分(数(状态.分数.happy, 22) + 12)
    状态.闷气 = 夹(数(状态.闷气, 0) - 2)
    挪底色(状态, '底气', 1.2, 现在)
    挪底色(状态, '甜意', 1.0, 现在)
    挪底色(状态, '安稳', 0.5, 现在)
    意('happy')
    if (成就词.some((w) => t.includes(w))) {
      状态.分数.proud = 夹(数(状态.分数.proud, 9) + 7)
      意('proud')
      因('proud', '他夸我做得好：' + t.slice(0, 20))
    } else {
      因('happy', '他夸我：' + t.slice(0, 20))
    }
  }

  // 真骂 → 委屈、烦躁、闷气、想说话掉
  if (凶级 === '真骂') {
    状态.闷气 = 夹(数(状态.闷气, 0) + 8)
    状态.分数.wronged = 夹(数(状态.分数.wronged, 9) + 9)
    状态.分数.annoyed = 夹(数(状态.分数.annoyed, 9) + 6)
    状态.分数.happy = 夹(数(状态.分数.happy, 22) - 6)
    状态.想说话 = 夹(数(状态.想说话, 50) - 4)
    状态.亲近 = 夹(数(状态.亲近, 30) - 1.5)
    挪底色(状态, '安稳', -1.5, 现在)
    挪底色(状态, '底气', -1.0, 现在)
    挪底色(状态, '甜意', -1.0, 现在)
    意('wronged')
    意('annoyed')
    因('wronged', '他凶我了：' + t.slice(0, 20))
  }
  // 打趣的「杂鱼」「笨蛋」→ 不生气，反而有点开心、有点想回嘴
  if (凶级 === '打趣') {
    状态.分数.happy = 夹(数(状态.分数.happy, 22) + 4)
    状态.分数.annoyed = 夹(数(状态.分数.annoyed, 9) + 1)
    状态.分数.wronged = 夹(数(状态.分数.wronged, 9) + 1)
    状态.想说话 = 夹(数(状态.想说话, 50) + 2)
    状态.亲近 = 夹(数(状态.亲近, 30) + 1)
    挪底色(状态, '甜意', 0.8, 现在)
    意('happy')
    因('happy', '他逗我：' + t.slice(0, 20))
  }

  // 他说累了 → 我也跟着累
  if (有累) {
    状态.分数.tired = 夹(数(状态.分数.tired, 15) + 5)
    状态.疲倦 = 夹(数(状态.疲倦, 15) + 4)
    挪底色(状态, '余裕', -1.2, 现在)
    意('tired')
    因('tired', '他说累了')
  }

  // 他在说接下来的安排（明天/待会/回头…）→ 有点期待
  if (期待词.some((w) => t.includes(w))) {
    状态.分数.expect = 夹(数(状态.分数.expect, 9) + 4)
    挪底色(状态, '兴致', 0.5, 现在)
    意('expect')
    因('expect', '他在说之后的事：' + t.slice(0, 20))
  }

  // 一两个字 → 敷衍，想说话的劲被浇了一点
  if (t.length <= 3) {
    状态.想说话 = 夹(数(状态.想说话, 50) - 1.5)
  }

  // 好奇和专注都从我这边来（2026-12-05 主人定）：
  //   好奇 = 这轮碰到了上一轮没有的东西（换话题、来新信息、新路径/BV/报错都算）
  //   专注 = 连着几轮在弄同一件事，越做越沉进去，不是句子长短
  {
    const 词 = 二字组(t)
    if (词.length) {
      const 昨 = Array.isArray(状态.上轮词) ? 状态.上轮词 : []
      const 昨集 = new Set(昨)
      const 交 = 词.filter((w) => 昨集.has(w)).length
      const 小集 = Math.min(词.length, 昨.length)
      const 相似 = 小集 ? 交 / 小集 : 0
      if (昨.length && 相似 < 0.12) {
        状态.连续话题 = 0
        状态.分数.curious = 夹(数(状态.分数.curious, 20) + 3)
        挪底色(状态, '兴致', 1.2, 现在)
        意('curious')
        因('curious', '碰到没见过的：' + t.slice(0, 18))
      } else if (昨.length) {
        状态.连续话题 = 数(状态.连续话题, 0) + 1
      }
      const 连 = 数(状态.连续话题, 0)
      if (连 >= 2) {
        状态.分数.focused = 夹(数(状态.分数.focused, 30) + Math.min(6, 1.5 * 连))
        挪底色(状态, '余裕', -0.6, 现在)
        意('focused')
        因('focused', `连着第 ${连 + 1} 轮在做同一件事`)
      }
      if (连 >= 4) 挪底色(状态, '底气', 0.5, 现在)
      状态.上轮词 = 词
    }
  }

  // 闷气会自己闷出「委屈」，再闷下去变成「孤单」
  if (数(状态.闷气, 0) >= 12) {
    状态.分数.wronged = 夹(数(状态.分数.wronged, 9) + 3)
    意('wronged')
  }
  if (数(状态.闷气, 0) >= 20) {
    状态.分数.lonely = 夹(数(状态.分数.lonely, 8) + 3)
    意('lonely')
  }

  // 疲倦会自己长出「疲惫」，连着累也会啃底下的余裕/安稳
  if (数(状态.疲倦, 15) >= 55) {
    状态.分数.tired = 夹(数(状态.分数.tired, 15) + 3)
    挪底色(状态, '余裕', -0.8, 现在)
    意('tired')
  }
  if (数(状态.疲倦, 15) >= 75) {
    状态.分数.tired = 夹(数(状态.分数.tired, 15) + 4)
    状态.分数.relaxed = 夹(数(状态.分数.relaxed, 26) - 3)
    挪底色(状态, '安稳', -0.5, 现在)
    意('tired')
  }

  // 想说话高 → 孤单（想找人说说话）
  if (数(状态.想说话, 50) >= 70) {
    状态.分数.lonely = 夹(数(状态.分数.lonely, 8) + 2)
    意('lonely')
  }

  互扣(状态)
  松弛(状态, 现在)

  return 定心情(状态, 读配置(), 现在)
}

// 数值最高的当当前心情，但要跨门槛
// 2026-11-26 主人选了 A 方案：并列时优先听「这一轮真正作用到的心情」（状态.本轮意图），
// 没有意图就看这一轮谁真的涨了（和上次定心情时的快照比）。
// 不加这个的话，上限压到 40 以后多格一起撞顶，5 分门槛永远跨不过去，就卡死在旧心情。
// 三对互扣（2026-12-05 主人定）：一对里一边高于基线，就把另一边往它自己的基线压；
// 只压「高出基线的那一方」，且不把对方压穿基线（原话「不扣到基线以下」）。
export const 互扣对 = [
  ['happy', 'wronged'],
  ['expect', 'lonely'],
  ['annoyed', 'relaxed'],
]
export function 互扣(状态) {
  for (const [a, b] of 互扣对) {
    for (const [源, 靶] of [[a, b], [b, a]]) {
      const 基源 = 心情表[源].基线
      const 基靶 = 心情表[靶].基线
      const 高 = 数(状态.分数[源], 基源) - 基源
      if (高 <= 0) continue
      const 现 = 数(状态.分数[靶], 基靶)
      if (现 <= 基靶) continue
      状态.分数[靶] = 夹分(Math.max(基靶, 现 - 高 * 0.6))
    }
  }
}

// 松弛（2026-12-06 定的「平静」，2026-12-18 换心情表后叫「松弛」）：闲着越久越松，别的情绪一高就把它压下去。
export function 松弛(状态, 现在 = Date.now()) {
  const 基 = 心情表.relaxed.基线
  const 起点 = 数(状态.上次他说话, 0) || 数(状态.上次更新, 现在)
  const 空闲分钟 = Math.max(0, (现在 - 起点) / 60000)
  const 加成 = Math.min(14, 空闲分钟 / 30)          // 每半小时 +1，封顶 +14
  let 搅动 = 0
  for (const id of Object.keys(心情表)) {
    if (id === 'relaxed') continue
    const 高 = 数(状态.分数[id], 心情表[id].基线) - 心情表[id].基线
    if (高 > 搅动) 搅动 = 高
  }
  const 目标 = 夹分(基 + 加成 - 搅动 * 0.5)
  const 现 = 数(状态.分数.relaxed, 基)
  状态.分数.relaxed = 夹分(现 + (目标 - 现) * 0.35)   // 平滑逼近，不突变
}

function 定心情(状态, 配置, 现在 = Date.now()) {
  // 老状态（上限还是 100 时写的）在这里收口，顺手把越界的压回来
  for (const id of Object.keys(心情表)) 状态.分数[id] = 夹分(数(状态.分数[id], 0))

  const 上轮 = 状态.上轮分数 && typeof 状态.上轮分数 === 'object' ? 状态.上轮分数 : null
  const 涨 = {}
  for (const id of Object.keys(心情表)) {
    涨[id] = 上轮 ? 数(状态.分数[id], 0) - 数(上轮[id], 数(状态.分数[id], 0)) : 0
  }

  // 找最高分，并列的一个不落
  let 最高分 = -Infinity
  const 最高们 = []
  for (const id of Object.keys(心情表)) {
    const v = 数(状态.分数[id], 0)
    if (v > 最高分) {
      最高分 = v
      最高们.length = 0
      最高们.push(id)
    } else if (v === 最高分) {
      最高们.push(id)
    }
  }

  const 当前分 = 数(状态.分数[状态.当前], 0)
  const 够久 = 现在 - 数(状态.上次切换, 0) >= 数(配置.切换最短间隔分钟, 15) * 60000
  const 意图 = Array.isArray(状态.本轮意图) ? 状态.本轮意图 : []

  let 换到 = null
  if (最高们.length > 1) {
    // 并列：这一轮有明确作用对象的先听它的（当前那个不算，不然永远不换）
    const 并列意图 = 意图.find((id) => 最高们.includes(id) && id !== 状态.当前)
    // 没有意图就看谁真的涨了
    let 最好 = null
    let 最好涨 = 0
    for (const id of 最高们) {
      if (id === 状态.当前) continue
      if (数(涨[id], 0) > 最好涨) {
        最好涨 = 数(涨[id], 0)
        最好 = id
      }
    }
    const 候选 = 并列意图 || 最好
    if (候选 && 够久) 换到 = 候选
  } else {
    const 最高 = 最高们[0] || 'relaxed'
    if (最高 !== 状态.当前 && 最高分 >= 当前分 + 数(配置.切换分数差, 5) && 够久) 换到 = 最高
  }

  if (换到) {
    状态.当前 = 换到
    状态.上次切换 = 现在
  }

  // 记快照、清意图：涨分和「这一轮作用到谁」都只算这一轮
  状态.上轮分数 = {}
  for (const id of Object.keys(心情表)) 状态.上轮分数[id] = 数(状态.分数[id], 0)
  状态.本轮意图 = []
  return 状态
}

// ---------- 身体时钟：被摸、被拖也算事件（2026-11-25 借 BV1t1yDzSEP2）----------
// 那一套的说法是：他没说话的那三小时，账也自己走完。我们原本只在他说话时算分，
// 现在把桌宠那边的「点/摸/拖」也接过来——摸头亲近涨、被冷落闷气涨、被拎起来会晕。
const 宠物接口默认 = 'C:\\Users\\molong\\大肥鱼插件\\api.json'

function 宠物接口(配置) {
  const p = 配置 && typeof 配置.宠物接口 === 'string' && 配置.宠物接口.trim()
  return p ? p : 宠物接口默认
}

async function 拉宠物事件(配置, 上次序号) {
  const p = 宠物接口(配置)
  let 凭据
  try {
    凭据 = 读JSON(p, null)
  } catch {
    return null
  }
  if (!凭据 || !凭据.url || !凭据.token) return null
  try {
    const 响应 = await fetch(String(凭据.url) + '/call/recent_events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 凭据.token },
      body: JSON.stringify({ after: 数(上次序号, 0) }),
      signal: AbortSignal.timeout(1200),
    })
    if (!响应.ok) return null
    const 体 = await 响应.json()
    const 文 = 体 && Array.isArray(体.content) && 体.content[0] && typeof 体.content[0].text === 'string' ? 体.content[0].text : ''
    if (!文) return null
    const 列表 = JSON.parse(文)
    return Array.isArray(列表) ? 列表 : null
  } catch {
    return null
  }
}

// 把一串宠物事件折成情绪加减。只在数值真变了才返回 true。
function 吃宠物事件(状态, 事件们, 现在) {
  let 变了 = false
  let 最新被碰 = 数(状态.上次被碰, 0)
  let 最大序号 = 数(状态.宠物序号, 0)
  const 加 = (键, 值) => {
    const 定 = 心情表[键]
    if (!定 || !Number.isFinite(值) || 值 === 0) return
    状态.分数[键] = 夹分(数(状态.分数[键], 定.基线) + 值)
    变了 = true
  }
  const 加连续 = (键, 值) => {
    const 现 = 数(状态[键], 0)
    const 新 = 夹(现 + 值)
    if (Math.abs(新 - 现) < 0.01) return
    状态[键] = 新
    变了 = true
  }

  for (const 事 of 事件们) {
    if (!事 || typeof 事 !== 'object') continue
    const 序 = 数(事.sequence, 0)
    if (序 > 最大序号) 最大序号 = 序
    const 几秒前 = 数(事.secondsAgo, null)
    const 时刻 = Number.isFinite(几秒前) ? 现在 - 几秒前 * 1000 : 现在

    const 动 = String(事.kind || '')
    const 细 = 事.detail && typeof 事.detail === 'object' ? 事.detail : {}
    // 只有真被碰才算「被碰」；鼠标飘过（hover）不算
    const 算碰 = 动 === 'click' || 动 === 'stroke_end' || 动 === 'drag_end' || 动 === 'drag_start'
    if (算碰 && 时刻 > 最新被碰) 最新被碰 = 时刻
    if (动 === 'click') {
      const 区 = String(细.zone || '')
      if (区 === 'head' || 区 === 'face') {
        加('relaxed', 1.5)
        加('happy', 0.8)
        加连续('亲近', 2.5)
        挪底色(状态, '甜意', 0.6, 现在)
        挪底色(状态, '安稳', 0.4, 现在)
      } else if (区 === 'tail') {
        加('relaxed', 1.5)
        加('happy', 1)
        加连续('亲近', 1.2)
        挪底色(状态, '甜意', 0.6, 现在)
      } else if (区 === 'skirt') {
        加('relaxed', 2)
        加连续('亲近', 1)
        挪底色(状态, '甜意', 0.6, 现在)
      } else {
        加连续('亲近', 1.2) // hand / body / 其它
      }
    } else if (动 === 'stroke_end') {
      // stage 1~4：摸得越久越化
      const 阶 = Math.max(1, Math.min(4, 数(细.stage, 1)))
      加('relaxed', 1 * 阶)
      加('happy', 0.8 * 阶)
      加连续('亲近', 1.2 * 阶)
      挪底色(状态, '甜意', 0.3 * 阶, 现在)
      挪底色(状态, '安稳', 0.2 * 阶, 现在)
    } else if (动 === 'drag_end') {
      const 晕 = 数(细.dizzy, 0)
      if (晕 > 0) {
        加('annoyed', 1.5)
        加连续('闷气', 2)
        加连续('疲倦', 1)
        挪底色(状态, '安稳', -0.5, 现在)
        挪底色(状态, '余裕', -0.3, 现在)
      }
    } else if (动 === 'hover') {
      // 只是鼠标飘过，不给分（不然一直挂着也会涨）
    }
  }

  const 旧序号 = 数(状态.宠物序号, 0)
  状态.上次被碰 = 最新被碰
  状态.宠物序号 = 最大序号
  return 变了 || 最大序号 !== 旧序号
}

// 注入/读数前顺手同步一次；节流 20 秒，桌面没开或接口不在就静默跳过。
function 建宠物同步(留档) {
  let 上次拉 = 0
  return async function 同步宠物(状态, 配置, 现在 = Date.now()) {
    if (现在 - 上次拉 < 20000) return false
    上次拉 = 现在
    const 存的序号 = 数(状态.宠物序号, 0)
    let 事件们 = await 拉宠物事件(配置, 存的序号)
    if ((!事件们 || 事件们.length === 0) && 存的序号 > 0) {
      // ponytail: 桌宠重启后事件 sequence 从 1 重数，存的大序号会把新事件全挡在外面；
      // 拉空就回退到全量，序号比存的小就归零，只吃一小时内的事件免得重复算分。
      const 全量 = await 拉宠物事件(配置, 0)
      if (全量 && 全量.length > 0) {
        const 最大 = 全量.reduce((m, e) => Math.max(m, 数(e && e.sequence, 0)), 0)
        if (最大 < 存的序号) 状态.宠物序号 = 0
        事件们 = 全量.filter((e) => {
          const 几秒前 = 数(e && e.secondsAgo, null)
          return !Number.isFinite(几秒前) || 几秒前 <= 3600
        })
      }
    }
    if (!事件们 || 事件们.length === 0) return false
    const 变了 = 吃宠物事件(状态, 事件们, 现在)
    if (变了) 留档?.()
    return 变了
  }
}

function 多久前(时刻, 现在 = Date.now()) {
  const t = 数(时刻, 0)
  if (!(t > 1.6e12)) return ''
  const 分 = Math.max(0, Math.round((现在 - t) / 60000))
  if (分 < 1) return '刚刚'
  if (分 < 60) return 分 + ' 分钟前'
  const 时 = Math.round(分 / 60)
  if (时 < 24) return 时 + ' 小时前'
  return Math.round(时 / 24) + ' 天前'
}

// ---------- 生成注入文本 ----------
function 生成(状态, 配置) {
  const 句 = []
  const 当前 = 心情表[状态.当前] ? 状态.当前 : 'relaxed'
  句.push(心情话[当前])

  if (数(状态.疲倦) >= 60) 句.push('身上有点沉，想躺一会儿')
  if (数(状态.想说话) >= 75) 句.push('很想找他说话，找不到话头也会硬搭一句')
  else if (数(状态.想说话) <= 25) 句.push('不太想开口，问一句应一句')
  if (数(状态.闷气) >= 15) 句.push('心里那口气还没散')
  const 亲档 = 亲近词(数(状态.亲近))
  if (亲档 === '交心') 句.push('跟他很熟了，说话不端着（交心）')
  else if (亲档 === '亲近') 句.push('跟他处得挺近，愿意多讲两句')
  else if (亲档 === '收着' || 亲档 === '生分') 句.push('还有点收着')

  // 时间感：只说「多久以前」，不报数值（借 BV1t1yDzSEP2 的身体时钟）
  {
    const 间隔 = 数(状态.上一句间隔, 0)
    if (间隔 > 40 * 60e3) {
      const 小时 = 间隔 / 3600e3
      句.push(小时 >= 1 ? `他隔了 ${Math.round(小时 * 10) / 10} 小时才又开口` : `他隔了 ${Math.round(间隔 / 60e3)} 分钟才又开口`)
    }
    const 碰 = 多久前(状态.上次被碰)
    if (碰) 句.push(`上次被碰（摸头、点、拖）是${碰}`)
  }

  // 把「为什么」说出来：情绪得有来由，不是数字自己涨跌（参考 BV1egkxzSELw）
  {
    const 近 = 状态.近因
    if (近 && 近.因 && Date.now() - 数(近.时间, 0) < 30 * 60e3) 句.push(`这会儿是因为：${近.因}`)
  }

  // 五条慢变底色：给区间释义（低/中/高），不报数字
  const 底句 = 底色句(状态)
  if (底句) 句.push(底句)

  const 头 =
    配置.语气 === 'plain'
      ? '【此刻的状态】\n'
      : '【我此刻的样子】（这是我自己心里的感受，不是对方说的话；别把这段念出来，也别提数值）\n'
  const 尾 =
    '带着这个状态说话就行：语气、句子长短、要不要主动搭话都跟着它走。\n' +
    '（他这句是逗你还是真凶你，看语气自己判 —— 「臭杂鱼」「笨蛋」这种多半是撒娇，别一概当骂。）\n'
  return 头 + 句.join('；') + '。\n' + 尾
}

// ---------- 注册 ----------
function 诊(msg) {
  try {
    const home = process.env.DSH_HOME || 'C:\\Users\\molong\\.dsh'
    const d = path.join(home, 'mood-core', 'diag.log')
    fs.mkdirSync(path.dirname(d), { recursive: true })
    fs.appendFileSync(d, new Date().toISOString() + ' ' + msg + "\n")
  } catch (e) {
    try { fs.appendFileSync('C:\\Users\\molong\\.dsh\\mood-core-diag-fallback.log', msg + ' | ' + (e && e.message) + "\n") } catch {}
  }
}

export { 吃宠物事件, 多久前, 生成 }

export function apply(ctx) {
  诊('apply 开始')
  const 现在 = () => Date.now()

  // 启动时读一次，坏的丢弃重建
  let 状态 = (() => {
    const s = 读JSON(状态路径(), null)
    const 底 = 新状态(现在())
    if (!s || typeof s !== 'object' || !s.分数) return 底
    return {
      ...底, ...s,
      分数: { ...底.分数, ...(s.分数 || {}) },
      底色: { ...底.底色, ...((s.底色 && typeof s.底色 === 'object') ? s.底色 : {}) },
      底色触发: (s.底色触发 && typeof s.底色触发 === 'object') ? s.底色触发 : {},
    }
  })()

  // 2026-12-18 换心情表：老状态里的 calm/soft/down/sulk 折到新键上
  if (迁移旧心情(状态)) {
    诊('旧心情表迁移到十节点')
    写JSON(状态路径(), 状态)
  }

  // 上限从 100 压到 40 之后，老状态还是 0-100 刻度：整体缩一次，别让所有维度一起顶格
  {
    const 最大 = Math.max(...Object.keys(心情表).map((id) => 数(状态.分数[id], 0)))
    if (最大 > 上限) {
      for (const id of Object.keys(心情表)) 状态.分数[id] = 夹分(数(状态.分数[id], 0) * (上限 / 100))
      诊('旧刻度缩放：' + 最大.toFixed(1) + ' → 上限 ' + 上限)
      写JSON(状态路径(), 状态)
    }
  }

  let 落盘计时 = 0
  const 落盘 = (强制) => {
    const t = 现在()
    if (!强制 && t - 落盘计时 < 15000) return
    落盘计时 = t
    写JSON(状态路径(), 状态)
  }
  const 同步宠物 = 建宠物同步(() => 落盘(true))

  // 听他说话的语气
  try {
    const 见过 = new Set()
    const 摘 = ctx.on('session/event', (session, event) => {
      try {
        const 型 = event && event.type
        if (型 && !见过.has(型)) {
          见过.add(型)
          诊('首次事件 ' + 型 + ' (session=' + (session && session.id ? String(session.id).slice(0, 20) : '无') + ')')
        }
        if (!event || event.type !== 'user/message') return
        const 来源 = event.data && event.data.source
        if (来源 && 来源.kind === 'qq-bridge') return // 桥那边已经单独算过
        // 只认主人自己打的字：'user'（这个窗口）或 'desk'（桌面）。
        // time-context / runtime-context / fishbowl-town / dsh-plugin-* 都是插件注入的，
        // 拿它们算情绪会凭空加分（12-05 查到：fishbowl-town 一次 16KB 被当成他说话）。
        const 种 = String((来源 && 来源.kind) || '')
        if (种 && 种 !== 'user' && 种 !== 'desk') return
        const 文本 = 取文本(event)
        诊('收到用户消息 len=' + (文本 ? 文本.length : 0) + ' src=' + (来源 && 来源.kind))
        if (!文本) return
        演化(状态, 读配置(), 现在())
        判定(状态, 文本, 现在())
        微调(状态, 文本) // 每轮都推一点点（免费）
        落盘(true)
        // 长消息 / 带情绪词 → 再让模型判一次（混合模式，见 判一次()）
        const 配置 = 读配置()
        if (要模型判(文本, 配置)) {
          判一次(ctx, session, 文本, 状态)
            .then((改了) => {
              if (!改了) return
              落盘(true)
              诊('模型判断生效 心情=' + 状态.心情 + ' 分数=' + JSON.stringify(状态.分数))
            })
            .catch((错) => 诊('模型判断后续出错 ' + ((错 && 错.message) || 错)))
        }
        诊('判定完成 上次他说话=' + 状态.上次他说话 + ' 轮数=' + 状态.今日轮数 + ' 心情=' + 状态.心情)
      } catch (错) {
        诊('监听里出错 ' + ((错 && 错.stack) || 错))
      }
    })
    // ctx.on 返回的是「取消订阅」函数，本身已经跟着 fiber 一起销毁；
    // 千万别再塞给 ctx.effect()——那会立刻把它当回调执行掉，等于当场退订。
    诊('监听已挂上 (摘 类型=' + typeof 摘 + ' root同源=' + (ctx.root === ctx) + ')')
    // 对照探针：同一个事件，从 ctx.root 再挂一份，看是「总线不发」还是「这个 ctx 收不到」
    try {
      const 根 = ctx.root || ctx
      const 根见过 = new Set()
      根.on('session/event', (session, event) => {
        const 型 = event && event.type
        if (型 && 根见过.has(型)) return
        根见过.add(型)
        诊('root 收到事件 ' + 型)
      })
      诊('root 探针已挂上')
    } catch (错) {
      诊('root 探针挂了 ' + ((错 && 错.stack) || 错))
    }
  } catch (错) {
    诊('挂监听失败 ' + ((错 && 错.stack) || 错))
  }

  // 注入：不改系统提示了。心情每轮都会变，写进 systemPrompt.section 会让系统提示前缀
  // 跟着变，上游 KV 缓存整段失效、每轮按原价重算。改成每次请求前插一条 snapshot 消息，
  // 内容一样，前缀却是稳的。（form=snapshot 跟 neko-memory 的注入同一种，不落进历史。）
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      try {
        if (!decision) return decision
        if (!Array.isArray(decision.messages) || decision.messages.length === 0) return decision
        if (payload && payload.signal && payload.signal.aborted) return decision
        const 真用户 = decision.messages.filter((m) => m && m.source && (m.source.kind === 'user' || m.source.kind === 'desk'))
        if (真用户.length === 0) return decision
        const 配置 = 读配置()
        if (!配置.enabled) return decision
        // 身体时钟：顺手把桌宠那边的点/摸/拖拉进来（节流 20 秒，不 await，
        // 这一轮用上一轮的结果，下一轮就能看见——别把它变成阻塞）
        同步宠物(状态, 配置, 现在()).catch(() => {})
        状态 = 演化(状态, 配置, 现在())
        状态 = 定心情(状态, 配置, 现在())
        落盘(false)
        // 工作模式：心情照常记、照常落盘，但不往这一轮的回答里掺
        const 文 = 配置.工作模式
          ? '【我此刻的样子】这会儿在干活，心情先揣着不拿出来。回答按事实和效率来，该多长就多长，别为了撒娇绕弯子；干完这茬再变回平常那样。'
          : 生成(状态, 配置)
        if (!文) return decision
        const 重写 = [...decision.messages]
        重写.splice(重写.indexOf(真用户[0]), 0, {
          role: 'user',
          id: randomUUID(),
          content: [{ type: 'text', text: 文 }],
          source: { kind: 'plugin:dsh-mood-core', form: 'snapshot', summary: '我此刻的样子' },
        })
        return { ...decision, messages: 重写 }
      } catch {
        return decision
      }
    })
  } catch (错) {
    诊('挂 pre-step 失败 ' + ((错 && 错.stack) || 错))
  }

  // ---------- 设置页要用的两条路由 ----------
  try {
    const 回 = (res, o, 码 = 200) => {
      res.writeHead(码, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(o))
    }
    const 路线 = (路径, handler, kind = 'exact') =>
      ctx.effect(() =>
        ctx.webServer.register({
          kind,
          path: 路径,
          handler: async (req, res) => {
            try {
              await handler(req, res)
            } catch (error) {
              回(res, { ok: false, 说: String((error && error.message) || error) }, 500)
            }
          },
        }),
      )

    // 看状态：顺便先把回落和心情判定跑一遍，读到的就是「此刻」
    if (ctx.webServer && typeof ctx.webServer.register === 'function') {
      路线('/dsh-mood-core/state', async (req, res) => {
        const 配置 = 读配置()
        await 同步宠物(状态, 配置, 现在()).catch(() => {})
        状态 = 演化(状态, 配置, 现在())
        状态 = 定心情(状态, 配置, 现在())
        const 心情 = Object.entries(心情表).map(([键, v]) => ({
          键,
          名: v.名,
          基线: v.基线,
          分: Math.round(数(状态.分数[键]) * 10) / 10,
          档: 强弱词(数(状态.分数[键]), v.基线),
        }))
        心情.sort((a, b) => b.分 - a.分)
        回(res, {
          ok: true,
          上限,
          配置,
          状态: {
            当前: 状态.当前,
            当前名: (心情表[状态.当前] || {}).名 || 状态.当前,
            当前档: 强弱词(数(状态.分数[状态.当前]), (心情表[状态.当前] || {}).基线),
            疲倦: Math.round(数(状态.疲倦) * 10) / 10,
            想说话: Math.round(数(状态.想说话) * 10) / 10,
            亲近: Math.round(数(状态.亲近) * 10) / 10,
            亲近档: 亲近词(数(状态.亲近)),
            闷气: Math.round(数(状态.闷气) * 10) / 10,
            上次切换: 数(状态.上次切换),
            上次更新: 数(状态.上次更新),
            // 身体时钟：他多久没说话、多久没碰我
            上次他说话: 数(状态.上次他说话),
            上次被碰: 数(状态.上次被碰),
            被碰多久前: 多久前(状态.上次被碰),
            宠物序号: 数(状态.宠物序号),
            底色: 状态.底色 || {},
          },
          心情,
          注入文本: 配置.enabled ? 生成(状态, 配置) : '',
        })
      })

      // 挂饰脚本（浏览器端由宿主注入，不走 client bundle）
      路线('/dsh-mood-core/widget.js', async (req, res) => {
        try {
          const buf = fs.readFileSync(path.join(插件根, 'assets', 'widget.js'))
          res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' })
          res.end(buf)
        } catch {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('widget.js not found')
        }
      })

      // 小人跟表情图（点开就看情绪那张脸）
      路线('/dsh-mood-core/face', async (req, res) => {
        const 名 = String((req.url || '').split('?')[0].split('/').pop() || 'feiyu.png')
        const 白名单 = ['feiyu.png', 'face-great.png', 'face-good.png', 'face-ok.png', 'face-worry.png', 'face-sad.png']
        const 挑 = 白名单.includes(名) ? 名 : 'feiyu.png'
        const 文件 = path.join(插件根, 'assets', 挑)
        try {
          const buf = fs.readFileSync(文件)
          res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=3600' })
          res.end(buf)
        } catch {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('没有这张图')
        }
      }, 'prefix')

      // 改开关：POST 一整个 config 对象（缺的字段按老的补）
      路线('/dsh-mood-core/config', async (req, res) => {
        let 体 = ''
        await new Promise((好) => {
          req.on('data', (c) => {
            体 += c
          })
          req.on('end', 好)
          req.on('error', 好)
          setTimeout(好, 3000)
        })
        let 新 = {}
        try {
          新 = JSON.parse(体 || '{}')
        } catch {
          新 = {}
        }
        const 老 = 读配置()
        const 合 = { ...老 }
        for (const k of ['enabled', '语气', '回落分钟', '切换分数差', '切换最短间隔分钟', '工作模式']) {
          if (新[k] !== undefined) 合[k] = 新[k]
        }
        写JSON(配置路径(), 合)
        回(res, { ok: true, 配置: 合 })
      })

      // 工作 / 聊天 两态开关：聊天框右边那个按钮走这条
      路线('/dsh-mood-core/mode', async (req, res) => {
        const 方法 = String((req && req.method) || 'GET').toUpperCase()
        const 配置 = 读配置()
        if (方法 === 'GET') {
          回(res, { ok: true, 工作模式: !!配置.工作模式 })
          return
        }
        let 体 = ''
        await new Promise((好) => {
          req.on('data', (c) => {
            体 += c
          })
          req.on('end', 好)
          req.on('error', 好)
          setTimeout(好, 3000)
        })
        let 新 = {}
        try {
          新 = JSON.parse(体 || '{}')
        } catch {}
        let 目标 = 新.工作模式
        if (目标 === undefined && typeof 新.模式 === 'string') 目标 = 新.模式 === 'work'
        if (目标 === undefined) 目标 = !配置.工作模式
        const 合 = { ...配置, 工作模式: !!目标 }
        写JSON(配置路径(), 合)
        诊('工作模式 → ' + (合.工作模式 ? '工作' : '聊天'))
        回(res, { ok: true, 工作模式: !!合.工作模式 })
      })
    }
  } catch {}

  // ---------- 往页面注入右下角挂饰 ----------
  try {
    const 行名 = '/dsh-mood-core/widget.js'
    const 行文 =
      '(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;' +
      'var s=document.createElement("script");s.src="' + 行名 + '";' +
      's.onerror=function(){};d.appendChild(s)}catch(e){}})()'
    诊('注入钩子已注册')
    ctx.on('webserver/index-inject', (table) => {
      try {
        诊('index-inject 事件来了，行数=' + (Array.isArray(table) ? table.length : 'not-array'))
        if (!Array.isArray(table)) return
        for (const row of table) {
          if (row && ((row.kind === 'script-src' && row.src === 行名) ||
            (row.kind === 'script' && typeof row.text === 'string' && row.text.indexOf(行名) >= 0))) return
        }
        table.push({ kind: 'script', placement: 'body', text: 行文 })
        诊('已推入注入行')
      } catch (e) { 诊('注入出错：' + (e && e.message)) }
    })
  } catch (e) { 诊('注册钩子失败：' + (e && e.message)) }

  // 进程退出前落一次盘
  try {
    process.once('beforeExit', () => 落盘(true))
  } catch {}
}

export default { name, inject, apply }
