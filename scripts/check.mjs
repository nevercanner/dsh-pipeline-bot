#!/usr/bin/env node
/**
 * 自检脚本 —— 这个仓库的「能装、能用」判据。
 *
 * 分三层，任一红灯即失败（退出码 1）：
 *   A. 清单与产物：package.json 的 dsh.client 声明、exports、产物语法
 *   B. Client 半形态：必须是经典脚本（不能带 ESM 关键字），否则宿主注入即语法错误
 *   C. 功能行为：用假宿主跑一遍「建群 → 加成员 → 人说话 → 跨项目派活 → 回执闭环 → 外部产品收件箱」
 *
 * 为什么 C 层用假宿主而不是真宿主：宿主是别人的进程，CI 里没有；
 * 但协作语义（谁被唤醒、回执叫醒谁）必须能独立验证，否则回归靠肉眼。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const problems = []
const ok = (label) => console.log(`  ✓ ${label}`)
const bad = (label, detail) => {
  problems.push(`${label}${detail === undefined ? '' : `：${detail}`}`)
  console.log(`  ✗ ${label}${detail === undefined ? '' : `：${detail}`}`)
}

// ── A. 清单与产物 ──
console.log('A. 清单与产物')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
pkg.dsh?.client?.platform === 'web'
  ? ok('dsh.client.platform = web')
  : bad('dsh.client.platform 缺失', '侧栏入口不会加载')
typeof pkg.exports?.['./client'] === 'string'
  ? ok(`exports["./client"] = ${pkg.exports['./client']}`)
  : bad('exports["./client"] 缺失')
typeof pkg.exports?.['.'] === 'object' && pkg.exports['.'].types
  ? ok('宿主入口与 types 已声明')
  : bad('宿主入口 exports["."] 不完整')

const libDir = join(root, 'lib')
if (!existsSync(join(libDir, 'index.js'))) {
  bad('lib/index.js 不存在', '先跑 npm run build')
} else {
  const files = readdirSync(libDir).filter((name) => name.endsWith('.js'))
  let syntaxBroken = 0
  for (const name of files) {
    try {
      execFileSync(process.execPath, ['--check', join(libDir, name)], { stdio: 'pipe' })
    } catch {
      syntaxBroken += 1
      bad(`lib/${name} 语法错误`)
    }
  }
  if (syntaxBroken === 0) ok(`lib 下 ${files.length} 个产物语法通过`)
  // 发言必须以 kind: 'say' 入群：写成 'report' 会被回执闸门拦下，
  // 于是 pipeline_say 的「@ 谁就唤醒谁」全靠人类触发，成员之间永远叫不醒。
  const toolsSrc = existsSync(join(libDir, 'tools.js')) ? readFileSync(join(libDir, 'tools.js'), 'utf8') : ''
  toolsSrc.includes("kind: 'say'")
    ? ok("pipeline_say 以 kind: 'say' 入群（成员发言能唤醒人，回执仍不唤醒）")
    : bad('pipeline_say 仍以 report 入群', '成员 @ 成员永远唤不醒，只有人能叫人')
}

// ── B. Client 半形态 ──
console.log('B. Client 半形态（经典脚本）')
const clientPath = join(libDir, 'client.js')
if (!existsSync(clientPath)) {
  bad('lib/client.js 不存在')
} else {
  const client = readFileSync(clientPath, 'utf8')
  client.includes('window.__ModuleLoader__.load(')
    ? ok('以 window.__ModuleLoader__.load 注册')
    : bad('未以 ModuleLoader.load 注册')
  const hasEsm = /^\s*(export|import)\s/m.test(client)
  if (hasEsm) bad('产物含 ESM 关键字', '经典脚本里 export/import 是语法错误，宿主注册会失败')
  else ok('不含 ESM 关键字')
  if (!client.includes('/plugins/dsh-pipeline-bot')) bad('Client 未指向自身 HTTP 面')
  else ok('Client 走 /plugins/dsh-pipeline-bot 数据面')
}

// ── C. 功能行为 ──
console.log('C. 功能行为（假宿主）')
process.env.DSH_HOME = join(root, '.selftest-home')
const { GroupBus } = await import(new URL('../lib/bus.js', import.meta.url).href)
const store = await import(new URL('../lib/store.js', import.meta.url).href)
const { inboxFor } = await import(new URL('../lib/bridge.js', import.meta.url).href)

const woken = []
const agent = (id) => ({
  id,
  phase: { kind: 'idle' },
  steer() {
    woken.push(id)
  },
  followup() {},
  inject() {},
  wakeDriver() {},
  options: { provider: 'p', model: 'm' },
})
const live = new Map([
  ['s-lead', agent('s-lead')],
  ['s-b', agent('s-b')],
  ['s-c', agent('s-c')],
])
const sessions = [
  { sessionId: 's-lead', cwd: 'D:/pA', updatedAt: 3, agentAvailable: true, projections: { values: { title: '管线维护' } } },
  { sessionId: 's-b', cwd: 'D:/pB', updatedAt: 2, agentAvailable: true, projections: { values: { title: 'chapter' } } },
  { sessionId: 's-c', cwd: 'D:/pC', updatedAt: 1, agentAvailable: true, projections: { values: { title: 'gate' } } },
]
const ctx = {
  get(name) {
    if (name === 'sessionController') {
      return { list: async () => ({ items: sessions }), create: async () => ({ sessionId: 's-room' }), rename: async () => ({}), prompt: async () => ({ accepted: true }) }
    }
    if (name === 'agents') return { get: (id) => live.get(id), list: () => [...live.values()], currentInitiator: () => undefined }
    if (name === 'agentLoop') return { resume: async () => ({ agent: agent('resumed') }) }
    if (name === 'workspaceRegistry') {
      return {
        list: () => [
          { id: 'wA', title: 'pA', path: 'D:/pA', sessionIds: [] },
          { id: 'wB', title: 'pB', path: 'D:/pB', sessionIds: [] },
          { id: 'wC', title: 'pC', path: 'D:/pC', sessionIds: [] },
        ],
        resolveByPath: async (path) => {
          const map = { 'D:/pA': 'wA', 'D:/pB': 'wB', 'D:/pC': 'wC' }
          return map[path] === undefined ? undefined : { id: map[path], path }
        },
        pinSession: async () => {},
        delete: async () => true,
        archiveSession: async () => {},
      }
    }
    return undefined
  },
}

const group = await store.createGroup('自检群', '管线维护', 'D:/pA')
await store.addMember(group.id, { name: 'chapter', sessionId: 's-b' })
await store.addMember(group.id, { name: 'gate', sessionId: 's-c' })
await store.addMember(group.id, { name: 'mavis', product: 'Mavis' })
const bus = new GroupBus({ ctx, groupId: group.id, logger: { info() {}, warn() {} } })

const members = await bus.members()
const names = members.members.map((m) => `${m.name}[${m.role}]`)
const expectMembers = ['管线维护[lead]', 'chapter[worker]', 'gate[worker]', 'mavis[external]']
JSON.stringify(names) === JSON.stringify(expectMembers)
  ? ok(`成员发现（跨项目 + 外部）：${names.join(' ')}`)
  : bad('成员发现不符', `实际 ${names.join(' ')}，期望 ${expectMembers.join(' ')}`)

const candidates = members.candidates.length
candidates === 3 ? ok(`候选池 ${candidates} 个会话`) : bad('候选池数量不符', String(candidates))

woken.length = 0
const human = await bus.speak({ from: '我', role: 'human', text: '跑第三章' })
human.targets[0] === '管线维护' && woken[0] === 's-lead'
  ? ok('人说话不 @ → 交给组长并唤醒')
  : bad('人说话路由不符', `targets=${human.targets} woken=${woken}`)

woken.length = 0
const assign = await bus.assign('复核时间线', ['gate', 'mavis'], { from: 'chapter' })
assign.task.deliveries.gate?.startsWith('steered')
  ? ok('跨项目派活 → 目标被 steer 唤醒')
  : bad('派活投递不符', JSON.stringify(assign.task.deliveries))
assign.task.deliveries.mavis?.includes('收件箱')
  ? ok('外部产品派活 → 进收件箱（降级不丢）')
  : bad('外部产品投递不符', JSON.stringify(assign.task.deliveries))

// 唤醒闸门：成员回执（report）永不唤醒；只有任务收齐后的内部系统收尾通知才允许叫醒发起者一次。
// 成员回执（report）一律只记录、不唤醒 —— 否则「发言→写回群→再唤醒」会活锁。
woken.length = 0
// 成员之间互相唤醒（kind 不是 report）：这是多 agent 在群里协作的主通道，
// 不能只允许「人叫人」——否则成员只能各自干活、抢不到对方。
woken.length = 0
const peer = await bus.speak({ from: 'chapter', role: 'member', kind: 'say', text: '@gate 你看下 s-b 那段判据' })
peer.targets.includes('gate') && woken.includes('s-c')
  ? ok(`成员 @ 成员 → 唤醒（${peer.targets.join('、')}）`)
  : bad('成员之间无法互相唤醒', `targets=${JSON.stringify(peer.targets)} woken=${JSON.stringify(woken)}`)

woken.length = 0
const report = await bus.report('复核通过', { from: 'gate', taskId: assign.task.id })
report.woke.length === 0 && woken.length === 0
  ? ok('回执不唤醒任何人（防活锁）')
  : bad('回执仍会唤醒', `woke=${report.woke} woken=${woken}`)

woken.length = 0
await bus.report('润色完成', { from: 'mavis', taskId: assign.task.id })
const wakeCount = woken.filter((id) => id === 's-b').length
wakeCount === 1
  ? ok('回执收齐 → 系统收尾恰好唤醒发起者一次（不靠人工催）')
  : bad('回执收齐未正确唤醒发起者', `s-b 被唤醒 ${wakeCount} 次（期望 1）`)

// 唤醒预算：60s 窗口内每群最多 3 次唤醒；超出的降级为「只入队不唤醒」。
// 不断言“恰好 3 次”——同一个群在本次自检里已被前面的用例消耗过额度，
// 这里断言的是**不变量**：窗口累计唤醒 ≤ 3，且至少有一次被标注预算用尽。
woken.length = 0
const speakResults = []
for (let i = 0; i < 5; i += 1) {
  speakResults.push(await bus.speak({ from: '我', role: 'human', kind: 'human', text: `@chapter 第${i + 1}次` }))
}
const budgetWakes = woken.length
const budgetNotes = speakResults.flatMap((r) => r.deliveries ?? []).filter((d) => /唤醒预算用尽/.test(String(d.detail)))
budgetWakes <= 3 && budgetNotes.length > 0
  ? ok(`唤醒预算生效（本次共唤醒 ${budgetWakes} 次 ≤3，${budgetNotes.length} 条被降级为只入队）`)
  : bad('唤醒预算不符', `唤醒 ${budgetWakes} 次 / 降级 ${budgetNotes.length} 条`)
// 静音开关：静音后谁都不唤醒，note 要直指「群已静音」——
// 否则人在面板上只会看到「没有唤醒任何人」，根本不知道是静音没关。
await store.setMuted(group.id, true)
woken.length = 0
const quiet = await bus.speak({ from: '我', role: 'human', kind: 'human', text: '@chapter 静音下不该有任何人被叫醒' })
quiet.targets.length === 0 && woken.length === 0 && /静音/.test(String(quiet.note))
  ? ok('群静音 → 谁都不唤醒，提示直指静音开关')
  : bad('群静音未生效', `targets=${JSON.stringify(quiet.targets)} woken=${JSON.stringify(woken)} note=${quiet.note}`)
await store.setMuted(group.id, false)

const done = await store.findTask(group.id, assign.task.id)
done?.status === 'reported' ? ok('任务状态收口为 reported') : bad('任务状态不符', String(done?.status))

// 群**不**占用会话：参考实现把群历史放在插件自己的存储/渲染里
const room = await bus.ensureRoomSession('D:/pA')
room === '' ? ok('群不创建任何会话（历史只在插件存储）') : bad('群仍在创建会话', room)
const anchored = await store.getGroup(group.id)
anchored.projectRoot === 'D:/pA' ? ok('群元数据记录锚定项目') : bad('锚定项目未记录', String(anchored.projectRoot))

// 不存在的项目必须报错而不是换项目
const fake = { ...anchored, projectRoot: 'C:\\definitely-not-a-project', roomSessionId: undefined }
const roomMod = await import(new URL('../lib/room.js', import.meta.url).href)
const resolved = await roomMod.resolveRoomProject({ ctx, logger: { info() {}, warn() {} } }, fake)
resolved.error !== undefined
  ? ok('指定项目不存在 → 明确报错（不伪造目录/不换项目）')
  : bad('不存在的项目未报错', JSON.stringify(resolved))

// 外部收件箱筛选
const inbox = inboxFor(
  [
    { id: 'm1', ts: 1, from: 'chapter', role: 'member', text: '@mavis 帮忙看下', kind: 'report' },
    { id: 'm2', ts: 2, from: 'gate', role: 'member', text: '无关消息', kind: 'report' },
  ],
  'mavis',
  0,
)
inbox.length === 1 && inbox[0].reason === 'mention'
  ? ok('外部收件箱只收 @ 自己的消息')
  : bad('外部收件箱筛选不符', JSON.stringify(inbox))

// E. 参数健壮性与成员身份（回归：模型传非字符串参数曾让工具抛 TypeError）
console.log('E. 参数健壮性与成员身份')
const { asText, asTextList, memberIdOf, avatarOf, colorOf } = await import(new URL('../lib/util.js', import.meta.url).href)

for (const [label, value] of [
  ['对象', { group: 'x' }],
  ['数组', ['a', 'b']],
  ['null', null],
  ['undefined', undefined],
  ['数字', 42],
]) {
  let threw = false
  try {
    asText(value)
  } catch {
    threw = true
  }
  threw ? bad(`asText(${label}) 抛错`) : ok(`asText(${label}) 不抛错 → ${JSON.stringify(asText(value)).slice(0, 24)}`)
}
asTextList('a').length === 1 && asTextList(['a', { b: 1 }]).length === 2
  ? ok('asTextList 接受字符串与数组')
  : bad('asTextList 行为不符')

// 群标识解析：曾经 `(ref ?? '').trim()` 在 ref 为对象时抛 TypeError
{
  const storeMod = await import(new URL('../lib/store.js', import.meta.url).href)
  const g = await storeMod.createGroup('参数健壮群', '组长', 'D:/pA')
  let threw = false
  try {
    // 复刻 index.ts 的解析路径：asText 后再 trim
    asText({ bad: true }).trim()
    asText(['x']).trim()
  } catch {
    threw = true
  }
  threw ? bad('群标识解析对非字符串抛错（就是被报的 TypeError）') : ok('群标识解析对非字符串不抛错')
  await storeMod.deleteGroup(g.id)
}

// 成员 id / 头像：稳定且可区分
const idA = memberIdOf('chapter')
const idB = memberIdOf('chapter')
idA === idB ? ok(`成员 id 稳定：${idA}`) : bad('成员 id 不稳定')
memberIdOf('管线维护') !== memberIdOf('chapter') ? ok('不同成员 id 不同') : bad('成员 id 撞了')
const av1 = avatarOf('chapter', 'chapter')
const av2 = avatarOf('chapter', 'chapter')
av1.color === av2.color && av1.glyph === 'C'
  ? ok(`头像稳定且取首字：${av1.glyph} ${av1.color}`)
  : bad('头像不稳定', JSON.stringify([av1, av2]))
avatarOf('管线维护', '管线维护').glyph === '管' ? ok('中文名取首字作头像') : bad('中文头像不符')
new Set(['chapter', 'gate', '管线维护', 'mavis'].map((n) => memberIdOf(n))).size === 4
  ? ok('多成员 id 互不相同')
  : bad('成员 id 有重复')
// 显式 emoji 优先
avatarOf('x', 'x', { glyph: '🐳' }).glyph === '🐳' ? ok('显式 emoji 头像优先') : bad('显式头像未生效')

// F. 寻址一致性：群名册 ↔ 会话总线名册；不在群里的目标按标题自动认领
console.log('F. 寻址一致性')
const { syncName } = await import(new URL('../lib/names.js', import.meta.url).href)
{
  const { mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const tmpProject = join(root, '.selftest-names')
  mkdirSync(join(tmpProject, '.dsh-bus'), { recursive: true })
  writeFileSync(join(tmpProject, '.dsh-bus', 'names.json'), JSON.stringify({ 'session-keep': { name: '已报名' } }), 'utf8')
  const wrote = await syncName({}, tmpProject, 'session-new', 'chapter')
  const wrote2 = await syncName({}, tmpProject, 'session-keep', '别的名字')
  const names = JSON.parse(readFileSync(join(tmpProject, '.dsh-bus', 'names.json'), 'utf8'))
  wrote && names['session-new']?.name === 'chapter'
    ? ok('群成员名写进总线名册（dsh_bus_* 可用同一名字寻址）')
    : bad('名册未写入', JSON.stringify(names))
  wrote2 === false && names['session-keep'].name === '已报名'
    ? ok('不覆盖对方自己报的名')
    : bad('名册被覆盖', JSON.stringify(names['session-keep']))
  rmSync(tmpProject, { recursive: true, force: true })
}

// 不在群里的目标：按会话标题自动认领
{
  const storeMod = await import(new URL('../lib/store.js', import.meta.url).href)
  const g2 = await storeMod.createGroup('认领测试群', '组长', 'D:/pA')
  const bus2 = new GroupBus({ ctx, groupId: g2.id, logger: { info() {}, warn() {} } })
  const spoke = await bus2.speak({ from: '我', role: 'human', text: '开始', targets: ['gate'] })
  const after = await storeMod.getGroup(g2.id)
  const adopted = after.members.some((m) => m.name === 'gate')
  spoke.targets.includes('gate') && adopted
    ? ok('目标不在群里时按标题自动认领并投递')
    : bad('自动认领失败', `targets=${spoke.targets} adopted=${adopted}`)
  let errored = ''
  try {
    await bus2.assign('做点事', ['根本不存在的人'], { from: '组长' })
  } catch (error) {
    errored = String(error?.message ?? error)
  }
  errored.includes('找不到') && errored.includes('可加入')
    ? ok('确实找不到时给出可加入候选，而不是 TypeError')
    : bad('找不到目标的报错不友好', errored)
  await storeMod.deleteGroup(g2.id)
}

// D. 双向中继（群之所以是群，而不是某个 agent 的分身）
console.log('D. 双向中继')
const { assistantTextOf, installMemberMirror } = await import(new URL('../lib/mirror.js', import.meta.url).href)
const { humanTextOf, installRoomRelay, installRoomModelMute, MIRROR_PREFIX } = await import(new URL('../lib/relay.js', import.meta.url).href)

assistantTextOf({ data: { message: { content: [{ type: 'text', text: '我改完了' }] } } }) === '我改完了'
  ? ok('成员回复正文可抽取')
  : bad('成员回复正文抽取失败')
assistantTextOf({ data: { message: { content: [{ type: 'tool-call', name: 'x' }] } } }) === undefined
  ? ok('纯工具调用不算发言')
  : bad('纯工具调用被当成发言')

humanTextOf([{ source: { kind: 'user' }, content: [{ type: 'text', text: '@gate 复核' }] }]) === '@gate 复核'
  ? ok('群会话里人的输入可抽取')
  : bad('人的输入抽取失败')
humanTextOf([{ source: { kind: 'user', origin: 'dsh-pipeline-bot' }, content: [{ type: 'text', text: '镜像' }] }]) === undefined
  ? ok('插件自己灌入的镜像消息被跳过（不会自我分派）')
  : bad('镜像消息未被跳过', '会导致无限循环')

// mirror：假 ctx 收集监听器，喂一条成员事件
const listeners = {}
const fakeCtx = { on(name, fn) { listeners[name] = fn; return () => { delete listeners[name] } } }
const recorded = []
const mirror = installMemberMirror({
  ctx: fakeCtx,
  groupsOfSession: async () => ['g1'],
  roomOfGroup: async () => 'room-1',
  record: async (sessionId, groupId, text) => { recorded.push({ sessionId, groupId, text }) },
})
listeners['session/event'](
  { header: { id: 's-b' } },
  { type: 'assistant/message', seq: 1, data: { message: { content: [{ type: 'text', text: '收到' }] } } },
)
await new Promise((r) => setTimeout(r, 50))
recorded.length === 1 && recorded[0].text === '收到'
  ? ok('成员会话的回复被写进群')
  : bad('镜像未写入群', JSON.stringify(recorded))
// 同一事件重复投递只记一次
listeners['session/event'](
  { header: { id: 's-b' } },
  { type: 'assistant/message', seq: 1, data: { message: { content: [{ type: 'text', text: '收到' }] } } },
)
await new Promise((r) => setTimeout(r, 50))
recorded.length === 1 ? ok('同一 event 不重复镜像') : bad('重复镜像', String(recorded.length))
mirror.dispose()

// relay：群会话的输入必须被放行（enter，否则消息不落盘、群里看不见）且分派给人
let dispatchedText = null
const relay = installRoomRelay({
  ctx: fakeCtx,
  groupOfRoom: async (id) => (id === 'room-1' ? 'g1' : undefined),
  dispatch: async (_g, text) => { dispatchedText = text; return { targets: ['gate'] } },
})
const decision = await listeners['agent/pre-step'](
  { agent: { id: 'room-1' }, messages: [{ source: { kind: 'user' }, content: [{ type: 'text', text: '@gate 复核' }] }], turn: 1, step: 1 },
  async () => ({ kind: 'enter', messages: [] }),
)
decision?.kind === 'enter' && dispatchedText === '@gate 复核'
  ? ok('群会话输入被分派且放行（消息才能落进会话日志）')
  : bad('群会话中继行为不符', `decision=${decision?.kind} dispatched=${dispatchedText}`)

// 压制群会话模型输出：agent/request 应把 maxTokens 压到 1
const mute = installRoomModelMute({ ctx: fakeCtx, groupOfRoom: async (id) => (id === 'room-1' ? 'g1' : undefined), dispatch: async () => ({ targets: [] }) })
const mutedConfig = await listeners['agent/request'](
  { agent: { id: 'room-1' }, turn: 1, step: 1 },
  async () => ({ provider: 'p', model: 'm', temperature: 0.7, maxTokens: 4096 }),
)
mutedConfig?.maxTokens === 1 && mutedConfig?.temperature === 0
  ? ok('群会话模型输出被压到 1 token（不产生分身式长回复）')
  : bad('群会话模型未压制', JSON.stringify(mutedConfig))
const normalConfig = await listeners['agent/request'](
  { agent: { id: 's-other' }, turn: 1, step: 1 },
  async () => ({ provider: 'p', model: 'm', maxTokens: 4096 }),
)
normalConfig?.maxTokens === 4096 ? ok('普通会话的模型配置不受影响') : bad('普通会话被误压制')
mute.dispose()
// 非群会话不拦截
const passthrough = await listeners['agent/pre-step'](
  { agent: { id: 's-other' }, messages: [], turn: 1, step: 1 },
  async () => ({ kind: 'enter', messages: ['x'] }),
)
passthrough?.kind === 'enter' ? ok('普通会话不受影响') : bad('普通会话被误拦截')
relay.dispose()

// ── 交接自动跟随：命名判定必须与 dsh-context-bridge 的规则一致 ──
{
  const { handoffRank } = await import(new URL('../lib/bus.js', import.meta.url).href)
  const cases = [
    ['chapter-handoff', 'chapter', 1],
    ['chapter-handoff-2', 'chapter', 2],
    ['chapter-handoff-13', 'chapter', 13],
    ['cast-handoff-2', 'cast', 2],
    ['chapter-handoff-x', 'chapter', undefined],
    ['chapter-handoff-0', 'chapter', undefined],
    ['chapter-handoff-1', 'chapter', undefined],
    ['跑章选手-handoff', '跑章选手', 1],
    ['chapter', 'chapter', undefined],
    ['chapter-handoff', 'cast', undefined],
    ['a.b-handoff', 'a.b', 1],
    ['a.b*handoff', 'a.b', undefined],
    // 现行 dsh-context-bridge：源名被占用时 pickFreeName 退让为 -2/-3…（无 handoff 字样）
    ['管线维护-2', '管线维护', 2],
    ['管线维护-3', '管线维护', 3],
    ['管线维护-13', '管线维护', 13],
    ['chapter-2', 'chapter', 2],
    ['a.b-2', 'a.b', 2],
    ['a.b*2', 'a.b*2', undefined],
    ['chapter-1', 'chapter', undefined],
    ['chapter-0', 'chapter', undefined],
    ['chapter-02', 'chapter', undefined],
    ['chapter-2x', 'chapter', undefined],
    ['chapter--2', 'chapter', undefined],
    ['chapter-handoff-2', 'chapter', 2],
    ['chapter-handoff', 'chapter', 1],
    ['chapter-handoff-2', 'chapter-handoff', 2],
    ['chapter-2', 'cast', undefined],
  ]
  const wrong = []
  for (const [name, base, want] of cases) {
    const got = handoffRank(name, base)
    if (got !== want) wrong.push(`${name}/${base} → ${got} 期望 ${want}`)
  }
  if (wrong.length === 0) ok(`交接接班人命名判定正确（${cases.length} 个用例）`)
  else bad('交接命名判定错误', wrong.join('; '))
}

// ── 现行 dsh-context-bridge 的数字后缀接班人：走完整 members() 自动改绑路径 ──
{
  const { readFileSync: readJson, writeFileSync: writeJson } = await import('node:fs')
  const namesFile = 'D:/pA/.dsh-bus/names.json'
  const successorId = `s-lead-numeric-${process.pid}`
  const successor = { sessionId: successorId, cwd: 'D:/pA', updatedAt: 9, agentAvailable: true, projections: { values: { title: '管线维护-2' } } }
  sessions.push(successor)
  const refreshed = await bus.members()
  const lead = refreshed.members.find((m) => m.name === '管线维护')
  lead?.sessionId === successorId
    ? ok('源名仍被占用的 -2 交接名可自动认领并改绑')
    : bad('数字后缀交接未自动认领', `lead.sessionId=${lead?.sessionId}; candidates=${JSON.stringify(refreshed.candidates.map((c) => [c.sessionId, c.name]))}`)
  const persisted = await store.getGroup(group.id)
  persisted?.members.find((m) => m.name === '管线维护')?.sessionId === successorId
    ? ok('自动认领的新绑定已持久化')
    : bad('自动认领的新绑定未持久化')
  // 自检的假项目名册落在真实 D:/pA；清掉本次测试会话，保证反复运行互不污染。
  try {
    const registered = JSON.parse(readJson(namesFile, 'utf8'))
    delete registered[successorId]
    writeJson(namesFile, JSON.stringify(registered, null, 2))
  } catch { /* 名册不可读不掩盖主断言 */ }
}

// 清理自检数据
const { rmSync } = await import('node:fs')
rmSync(process.env.DSH_HOME, { recursive: true, force: true })

console.log('')
if (problems.length === 0) {
  console.log('全部通过 ✓')
  process.exit(0)
}
console.log(`失败 ${problems.length} 项：`)
for (const item of problems) console.log(`  - ${item}`)
process.exit(1)
