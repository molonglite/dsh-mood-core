// 攒账：谢谢/辛苦了 攒够 3 笔才让 happy 涨，2 笔不动；你真笨/笨蛋 同理走 annoyed。
import test from 'node:test'
import assert from 'node:assert/strict'
import { 判定 } from '../lib/index.js'

const 基线 = { calm: 26, happy: 22, curious: 20, focused: 22, tired: 15, annoyed: 9, down: 9, lonely: 8, soft: 9, sulk: 8 }

function 新底(现在) {
  return {
    分数: { ...基线 },
    当前: 'calm',
    疲倦: 15,
    想说话: 50,
    亲近: 30,
    闷气: 0,
    上次更新: 现在,
    上次他说话: now0(现在),
    上次切换: 0,
    今日轮数: 0,
    上次被碰: 0,
    宠物序号: 0,
    攒账: { 好话: 0, 难听: 0 },
  }
}
const now0 = (t) => t

test('好话攒够 3 笔才涨 happy', () => {
  const t = Date.now()
  const s = 新底(t)
  判定(s, '谢谢', t)
  判定(s, '谢谢', t + 1000)
  assert.equal(s.分数.happy, 22, '两笔不该动')
  assert.equal(s.攒账.好话, 2)
  判定(s, '辛苦了', t + 2000)
  assert.equal(s.分数.happy, 27, '第三笔 +5')
  assert.equal(s.攒账.好话, 0, '攒完清零')
})

test('难听攒够 3 笔才涨 annoyed', () => {
  const t = Date.now()
  const s = 新底(t)
  判定(s, '你真笨', t)
  判定(s, '笨死了', t + 1000)
  assert.equal(s.分数.annoyed, 9, '两笔不该动')
  判定(s, '臭鱼', t + 2000)
  assert.equal(s.分数.annoyed, 13, '第三笔 +4')
  assert.equal(s.攒账.难听, 0)
})

test('好话和难听各攒各的，互不清零', () => {
  const t = Date.now()
  const s = 新底(t)
  判定(s, '谢谢', t)
  判定(s, '笨蛋', t + 1000)
  assert.equal(s.攒账.好话, 1)
  assert.equal(s.攒账.难听, 1)
})
