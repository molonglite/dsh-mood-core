import test from 'node:test'
import assert from 'node:assert/strict'
import { 判定, 生成 } from '../lib/index.js'

// 参考 BV1egkxzSELw：「我只需要让她知道为什么高兴」
test('被夸之后，心情带着理由', () => {
  const 状态 = { 分数: {}, 想说话: 50, 亲近: 30 }
  判定(状态, '你改得真好，好可爱', Date.now())
  assert.ok(状态.近因, '要有近因')
  assert.equal(状态.近因.心情, 'happy')
  assert.match(状态.近因.因, /他夸我/)
  const 话 = 生成(状态, { 语气: 'plain' })
  assert.match(话, /这会儿是因为：他夸我/)
})

test('被凶之后，理由记的是委屈', () => {
  const 状态 = { 分数: {}, 想说话: 50, 亲近: 30 }
  判定(状态, '滚开 闭嘴 别烦我', Date.now())
  assert.equal(状态.近因 && 状态.近因.心情, 'wronged')
  assert.match(状态.近因.因, /他凶我/)
})

test('理由太旧就不往注入里写', () => {
  const 状态 = { 分数: {}, 想说话: 50, 亲近: 30, 近因: { 心情: 'happy', 因: '他夸我', 时间: Date.now() - 31 * 60e3 } }
  const 话 = 生成(状态, { 语气: 'plain' })
  assert.ok(!话.includes('这会儿是因为'))
})
