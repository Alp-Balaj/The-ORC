// Free: quitWithDeadline saves first, force-exits at the deadline. node --no-warnings tests/quit-deadline.test.ts
import { quitWithDeadline } from '../src/main/quit-deadline.ts'
let failed = 0
const ok = (w: string, c: boolean): void => { if (!c) failed++; console.log(`${c ? 'ok  ' : 'FAIL'} ${w}`) }
function run() {
  const log: string[] = []
  let fire: () => void = () => {}
  let cancelled = false
  quitWithDeadline({
    quit: () => log.push('quit'), cleanup: () => log.push('cleanup'), exit: (c) => log.push(`exit${c}`),
    setTimer: (fn) => { fire = fn; return { cancel: () => { cancelled = true } } }
  })
  return { log, fire: () => fire(), cancelled: () => cancelled }
}
const a = run()
ok('saves before quit', a.log.join() === 'cleanup,quit')
a.fire()
ok('hung quit: cleanup again then exit(0)', a.log.join() === 'cleanup,quit,cleanup,exit0')
const b = run()
ok('quit finishing in time: nothing extra until timer', b.log.join() === 'cleanup,quit')
console.log(failed ? `${failed} FAILED` : 'all ok'); process.exit(failed ? 1 : 0)
