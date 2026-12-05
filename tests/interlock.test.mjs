import { test } from 'node:test'
import assert from 'node:assert/strict'
import { 互扣 } from '../lib/index.js'

const 状 = (o) => ({
  分数: {
    calm: 26, happy: 22, curious: 20, focused: 22, tired: 15,
    annoyed: 9, down: 9, lonely: 8, soft: 9, sulk: 8,
    ...o,
  },
})

test('开心冲高 → 低落往基线压，但不压穿基线', () => {
  const s = 状({ happy: 40, down: 30 })
  互扣(s)
  assert.ok(s.分数.down < 30, '低落该被压下去')
  assert.ok(s.分数.down >= 9, '不许压穿基线')
})

test('对方已经在基线 → 不再往下凹', () => {
  const s = 状({ happy: 40, down: 9 })
  互扣(s)
  assert.equal(s.分数.down, 9)
})

test('反向也成立：低落高时开心被压', () => {
  const s = 状({ happy: 30, down: 40 })
  互扣(s)
  assert.ok(s.分数.happy < 30)
})

test('三对都生效', () => {
  const s = 状({ soft: 40, lonely: 20, annoyed: 40, sulk: 20 })
  互扣(s)
  assert.ok(s.分数.lonely < 20 && s.分数.sulk < 20)
})
