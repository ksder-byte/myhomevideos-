import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes} from 'node:crypto'

const windowSeconds = 1800

export function viewCounter(path,library) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS video_views(video TEXT PRIMARY KEY, total INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS recent_views(token TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS recent_views_expiry ON recent_views(expires);`)
  db.exec(`CREATE TABLE IF NOT EXISTS view_minutes (
    minute INTEGER NOT NULL, video TEXT NOT NULL, hits INTEGER NOT NULL,
    PRIMARY KEY(minute,video)
  ) STRICT;`)
  const increment = db.prepare('INSERT INTO view_minutes VALUES(?,?,1) ON CONFLICT(minute,video) DO UPDATE SET hits=hits+1')
  const expire = db.prepare('DELETE FROM view_minutes WHERE minute<=?')
  const ranking = db.prepare('SELECT video AS key,SUM(hits) AS views FROM view_minutes WHERE minute>? GROUP BY video ORDER BY views DESC, MAX(minute) DESC, video')
  function trends(days) {
    return ranking.all(Math.floor(Date.now()/60000)-days*1440)
  }
  const prune = db.prepare('DELETE FROM recent_views WHERE expires<=?')
  const claim = db.prepare('INSERT OR IGNORE INTO recent_views(token,expires) VALUES(?,?)')
  const add = db.prepare('INSERT INTO video_views(video,total) VALUES(?,1) ON CONFLICT(video) DO UPDATE SET total=total+1')
  const read = db.prepare('SELECT total FROM video_views WHERE video=?')
  const all = db.prepare('SELECT video,total FROM video_views')

  db.exec(`CREATE TABLE IF NOT EXISTS moments (
    source TEXT NOT NULL, segment INTEGER NOT NULL, hits INTEGER NOT NULL, PRIMARY KEY(source,segment)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS moment_sessions (
    token TEXT PRIMARY KEY, expires INTEGER NOT NULL, source TEXT NOT NULL, mask TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS moment_expiry ON moment_sessions(expires);`)
  const active = db.prepare('SELECT expires FROM recent_views WHERE token=? AND expires>?')
  const open = db.prepare('INSERT OR IGNORE INTO moment_sessions VALUES(?,?,?,?)')
  const prior = db.prepare('SELECT mask FROM moment_sessions WHERE token=? AND source=? AND expires>?')
  const save = db.prepare('UPDATE moment_sessions SET mask=? WHERE token=?')
  const cleanup = db.prepare('DELETE FROM moment_sessions WHERE expires<=?')
  const hit = db.prepare('INSERT INTO moments VALUES(?,?,1) ON CONFLICT(source,segment) DO UPDATE SET hits=hits+1')
  const heat = db.prepare('SELECT segment,hits FROM moments WHERE source=? AND hits>=3')
  async function moments(req,params,send) {
    const key=params.get('key')
    const {records,byKey}=await library()
    if (!byKey.has(key)) return send(404,'Видео не найдено')
    const source=records?.get(key)?.folder || key
    if (req.method==='GET') {
      const bins=Array(60).fill(0)
      for (const row of heat.all(source)) bins[row.segment]=row.hits
      const peak=Math.max(...bins,1)
      return send(200,JSON.stringify(bins.map(n=>Math.round(100*n/peak))),'application/json')
    }
    if (req.method!=='POST') return send(405,'')
    const token=req.headers['x-playback']
    if (!/^[a-f0-9]{64}$/.test(token) || req.headers['x-mhv']!=='1' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin')) return send(403,'')
    const mask=req.headers['x-segments']
    if (!/^[01]{60}$/.test(mask)) return send(400,'')
    const session=prior.get(token,source,Date.now())
    if (!session) return send(403,'')
    db.exec('BEGIN IMMEDIATE')
    try {
      const before=session.mask
      const merged=[...mask].map((bit,i)=>{
        if (bit==='1' && before[i]==='0') hit.run(source,i)
        return bit==='1' ? bit : before[i]
      }).join('')
      if (merged!==before) save.run(merged,token)
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    return send(204,'')
  }
  async function record(req,res,params,send) {
    const reply = (status,data) => send(status,JSON.stringify(data),'application/json')
    if (req.method !== 'POST') return reply(405,{error:'POST required'})
    if (req.headers['x-mhv'] !== '1' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))
      return reply(403,{error:'Запрос отклонён'})
    const key = params.get('key')
    const {records,byKey}=await library()
    if (!byKey.has(key)) return reply(404,{error:'Видео не найдено'})
    const id = /(?:^|;\s*)mhv_view=([a-f0-9]{32})(?:;|$)/.exec(req.headers.cookie || '')?.[1] ||
      randomBytes(16).toString('hex')
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')
    res.setHeader('Set-Cookie','mhv_view='+id+'; Path=/api/views; HttpOnly; SameSite=Strict; Max-Age='+windowSeconds+
      (local && !req.socket.encrypted ? '' : '; Secure'))
    const token = createHash('sha256').update(id).update(key).digest('hex')
    const now = Date.now()
    let total,playback
    db.exec('BEGIN IMMEDIATE')
    try {
      prune.run(now)
      cleanup.run(now)
      if (claim.run(token,now+windowSeconds*1000).changes) {
        add.run(key)
        const minute = Math.floor(now/60000)
        increment.run(minute,key)
        expire.run(minute-30*1440)
      }
      // Keep playback valid for long videos independently of the view cooldown.
      const {expires}=active.get(token,now)
      playback=createHash('sha256').update(token+':'+expires).digest('hex')
      open.run(playback,now+6*3600000,records?.get(key)?.folder || key,'0'.repeat(60))
      total = read.get(key).total
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return reply(200,{views:total,playback})
  }
  return {record,moments,trends,counts:() => new Map(all.all().map(row => [row.video,row.total]))}
}
