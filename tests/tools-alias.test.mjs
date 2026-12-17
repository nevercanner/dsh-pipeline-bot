/**
 * 回归：弱模型会把 schema 里的 text 猜成 message/report/content。
 * 真实事故：微信 lane 连续 4 次 pipeline_say({message}) 得「消息为空」、
 * 4 次 pipeline_report({report}) 得「回执内容为空」；正文并未被吞，而是键名没命中。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerBusTools } from '../src/tools.ts'

function harness() {
  const tools = new Map()
  const calls = { speak: [], assign: [], report: [] }
  const bus = {
    speak: async (opts) => {
      if (!String(opts.text ?? '').trim()) throw new Error('消息为空')
      calls.speak.push(opts)
      return { message: { id: 'm1' }, deliveries: [], targets: [], note: '' }
    },
    assign: async (brief, targets, opts) => {
      if (!String(brief ?? '').trim()) throw new Error('派活内容为空')
      calls.assign.push({ brief, targets, opts })
      return { task: { id: 'task-1', status: 'dispatched', deliveries: {} } }
    },
    group: async () => ({ tasks: [ { id: 'task-A', targets: ['成员'] }, { id: 'task-B', targets: ['成员'] } ] }),
    report: async (text, opts) => {
      if (!String(text ?? '').trim()) throw new Error('回执内容为空')
      calls.report.push({ text, opts })
      return opts.taskId === undefined ? { message: { id: 'm1' }, woke: [] } : { task: { id: opts.taskId, status: 'reported' }, woke: [] }
    },
  }
  registerBusTools({
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    busForCaller: async () => bus,
    identityOfCaller: async () => ({ name: '成员', role: 'member', sessionId: 's-self' }),
  })
  return { tools, calls }
}

test('pipeline_say：text 正常；message/content/body 别名不丢正文', async () => {
  const { tools, calls } = harness()
  const say = tools.get('pipeline_say')
  await say.execute({ text: '正常 text' }, {})
  for (const key of ['message', 'content', 'body']) {
    const r = await say.execute({ [key]: '别名 ' + key }, {})
    assert.match(r.text, /已发到群里/, key)
  }
  assert.deepEqual(calls.speak.map((c) => c.text), ['正常 text', '别名 message', '别名 content', '别名 body'])
  assert.ok(calls.speak.every((c) => c.kind === 'say'))
})

test('pipeline_report：text 正常；report/message/content 别名不误报空回执，taskId 不被正文污染', async () => {
  const { tools, calls } = harness()
  const report = tools.get('pipeline_report')
  const a = await report.execute({ text: '正式 text', taskId: 'task-A' }, {})
  const b = await report.execute({ report: '别名 report', taskId: 'task-B' }, {})
  const c = await report.execute({ message: '别名 message', taskId: 'task-A' }, {})
  assert.match(a.text, /task-A/)
  assert.match(b.text, /task-B/)
  assert.match(c.text, /task-A/)
  assert.deepEqual(calls.report.map((c) => c.text), ['正式 text', '别名 report', '别名 message'])
  assert.equal(calls.report[0].opts.taskId, 'task-A')
  assert.equal(calls.report[1].opts.taskId, 'task-B')
  assert.equal(calls.report[2].opts.taskId, 'task-A')
  await assert.rejects(() => report.execute({ message: '无任务号' }, {}), /taskId 必填/)
  await assert.rejects(() => report.execute({ message: '错任务号', taskId: 'task-XXX' }, {}), /任务号不存在/)
})

test('pipeline_assign：brief 正常；task/description 别名不丢任务正文', async () => {
  const { tools, calls } = harness()
  const assign = tools.get('pipeline_assign')
  await assign.execute({ brief: '正式 brief', targets: ['甲'] }, {})
  await assign.execute({ task: '别名 task', targets: ['乙'] }, {})
  assert.deepEqual(calls.assign.map((c) => c.brief), ['正式 brief', '别名 task'])
})

test('非法调用仍明确报错：全部别名为空时不能静默成功', async () => {
  const { tools } = harness()
  await assert.rejects(() => tools.get('pipeline_say').execute({ message: '   ' }, {}), /消息为空/)
  await assert.rejects(() => tools.get('pipeline_report').execute({ report: '', taskId: 'task-A' }, {}), /回执内容为空/)
})
