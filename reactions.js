import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes} from 'node:crypto'

const digest = id => createHash('sha256').update(id).digest('hex')
const cookie = req => /(?:^|;\s*)mhv_vote=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie || '')?.[1]

export function reactions(path,library) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS reactions(
      voter TEXT NOT NULL, video TEXT NOT NULL, value INTEGER NOT NULL CHECK(value IN(-1,1)),
      PRIMARY KEY(voter,video)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS reactions_video ON reactions(video,value);`)
  const put = db.prepare('INSERT INTO reactions VALUES(?,?,?) ON CONFLICT(voter,video) DO UPDATE SET value=excluded.value')
  const remove = db.prepare('DELETE FROM reactions WHERE voter=? AND video=?')
  const mine = db.prepare('SELECT video,value FROM reactions WHERE voter=?')
  const summary = 'SELECT video,SUM(value=1) AS likes,SUM(value=-1) AS dislikes FROM reactions'
  const totals = db.prepare(summary+' GROUP BY video')
  const single = db.prepare(summary+' WHERE video=? GROUP BY video')

  // Only aggregated support from a cohort is exposed to the client.
  const neighbors = db.prepare(`WITH peers AS (
    SELECT other.voter, COUNT(*) AS common
    FROM reactions AS own JOIN reactions AS other ON other.video=own.video
    WHERE own.voter=:me AND own.value=1 AND other.value=1 AND other.voter<>:me
    GROUP BY other.voter HAVING COUNT(*)>=2
    ORDER BY common DESC,other.voter LIMIT 80
  )
  SELECT r.video, SUM(MIN(p.common,5)) AS support
  FROM peers p JOIN reactions r ON r.voter=p.voter AND r.value=1
  WHERE NOT EXISTS (SELECT 1 FROM reactions m WHERE m.voter=:me AND m.video=r.video)
  GROUP BY r.video HAVING COUNT(*)>=2`)

  function ratings(req) {
    const result = new Map()
    for (const {video,likes,dislikes} of totals.iterate())
      result.set(video,{likes,dislikes,reaction:0})
    const id = cookie(req)
    if (id) for (const row of mine.iterate(digest(id))) {
      const record = result.get(row.video)
      if (record) record.reaction = row.value
    }
    if (id) for (const {video,support} of neighbors.iterate({me:digest(id)})) {
      const row = result.get(video)
      if (row) row.peerBoost = Math.min(3,Math.log2(1+support/2))
    }
    return result
  }

  async function vote(req,res,params,send) {
    const reply = (code,data) => send(code,JSON.stringify(data),'application/json')
    if (req.method !== 'POST') return reply(405,{error:'POST required'})
    if (req.headers['x-mhv'] !== '1' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))
      return reply(403,{error:'Запрос отклонён'})
    const key = params.get('key')
    const value = params.get('value')
    if (!['1','-1','0'].includes(value)) return reply(400,{error:'Некорректная оценка'})
    if (!(await library()).byKey.has(key)) return reply(404,{error:'Видео не найдено'})
    const id = cookie(req) || randomBytes(24).toString('hex')
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')
    res.setHeader('Set-Cookie','mhv_vote='+id+'; Path=/api; HttpOnly; SameSite=Strict; Max-Age=31536000'+
      (local && !req.socket.encrypted ? '' : '; Secure'))
    const reaction = Number(value)
    if (reaction) put.run(digest(id),key,reaction)
    else remove.run(digest(id),key)
    const {likes=0,dislikes=0} = single.get(key) || {}
    return reply(200,{likes,dislikes,reaction})
  }
  return {vote,ratings}
}
