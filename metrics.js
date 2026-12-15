import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'

const day = time=>new Date(time+10800000).toISOString().slice(0,10)
export function metrics(path) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS traffic(date TEXT PRIMARY KEY, visits INTEGER, cdn INTEGER, direct INTEGER) STRICT`)
  const increment = db.prepare(`INSERT INTO traffic VALUES(?,?,?,?) ON CONFLICT(date) DO UPDATE SET
    visits=visits+excluded.visits,cdn=cdn+excluded.cdn,direct=direct+excluded.direct`)
  const days = db.prepare('SELECT * FROM traffic WHERE date>=?')
  const views = db.prepare(`SELECT date(minute*60,'unixepoch','+3 hours') AS date,sum(hits) AS hits
    FROM view_minutes WHERE minute>=? GROUP BY 1`)
  // Media redirects must not wait on a disk write for every preview.
  const redirects=new Map()
  function flush() {
    for (const [date,counts] of redirects) {
      increment.run(date,0,counts.cdn,counts.direct)
      redirects.delete(date)
    }
  }
  const writer=setInterval(()=>{
    try { flush() } catch (e) { console.error('Traffic counters',e.code) }
  },5000).unref()
  const active = new Map()
  function prune(now) {
    for (const [id,entry] of active) if (now-entry.time>=1800000) active.delete(id)
  }
  const timer=setInterval(()=>prune(Date.now()),60000).unref()
  return {
    close(){clearInterval(timer);clearInterval(writer);flush();db.close()},
    pulse(req,res,send,now=Date.now()) {
      if (req.method!=='POST' || req.headers['x-mhv']!=='1' ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin')) return send(403,'')
      let id = /(?:^|;\s*)mhv_live=([a-f0-9]{32})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
      if (!id) {
        id = randomBytes(16).toString('hex')
        res.setHeader('Set-Cookie','mhv_live='+id+'; Path=/api/pulse; HttpOnly; SameSite=Strict'+
          (req.socket.encrypted || req.headers['x-forwarded-proto']==='https'?'; Secure':''))
      }
      const last = active.get(id)
      if (!last || now-last.time>=1800000) {
        if (active.size>=50000) return send(429,'')
        increment.run(day(now),1,0,0)
      }
      active.set(id,{time:now,playing:req.headers['x-playing']==='1'})
      return send(204,'')
    },
    redirect(cdn,now=Date.now()) {
      const date=day(now)
      if (!redirects.has(date)) redirects.set(date,{cdn:0,direct:0})
      redirects.get(date)[cdn?'cdn':'direct']++
    },
    report(now=Date.now()) {
      flush()
      prune(now)
      const online = [...active.values()].filter(e=>now-e.time<70000)
      const series = Array.from({length:30},(_,i)=>({date:day(now-(29-i)*86400000),visits:0,cdn:0,direct:0,hits:0}))
      const index = new Map(series.map(d=>[d.date,d]))
      for (const row of [...days.all(series[0].date),...views.all(Math.floor(now/60000)-43200)])
        if (index.has(row.date)) Object.assign(index.get(row.date),row)
      return {online:online.length,playing:online.filter(e=>e.playing).length,series}
    }
  }
}
