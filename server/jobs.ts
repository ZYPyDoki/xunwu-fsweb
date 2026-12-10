/**
 * server/jobs.ts
 * 职责：进程内定时任务（单进程部署，不引入额外调度依赖）
 *   - 超期自动下架：每 10 分钟扫描一次；
 *   - 合并推送：到达推送间隔且不在免打扰时段时，把积压通知合成一张卡片发出。
 */
import { runExpiry } from './policy'
import { digestIntervalMinutes, flushDigest } from './notify'

const EXPIRY_INTERVAL = 10 * 60 * 1000
const DIGEST_CHECK_INTERVAL = 5 * 60 * 1000

let lastDigestAt = 0

async function tickDigest(): Promise<void> {
  const interval = digestIntervalMinutes() * 60 * 1000
  if (Date.now() - lastDigestAt < interval) return
  const sent = await flushDigest()
  if (sent) lastDigestAt = Date.now()
}

export function startJobs(): void {
  const expiryTimer = setInterval(() => {
    try {
      runExpiry()
    } catch (error) {
      console.error('[jobs] 超期下架失败', error)
    }
  }, EXPIRY_INTERVAL)

  const digestTimer = setInterval(() => {
    void tickDigest().catch((error) => console.error('[jobs] 合并推送失败', error))
  }, DIGEST_CHECK_INTERVAL)

  // 不阻止进程退出（pm2 / docker 正常停止）
  expiryTimer.unref?.()
  digestTimer.unref?.()

  // 启动后立即跑一次，兜住停机期间超期的物品
  try {
    runExpiry()
  } catch (error) {
    console.error('[jobs] 启动超期扫描失败', error)
  }
}
