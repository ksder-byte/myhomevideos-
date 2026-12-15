import {DatabaseSync} from 'node:sqlite'

export function queue(path) {
  if (!path) return null
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS control(id INTEGER PRIMARY KEY,paused INTEGER DEFAULT 0,beat INTEGER DEFAULT 0);
    INSERT OR IGNORE INTO control(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS jobs(folder TEXT PRIMARY KEY,priority INTEGER DEFAULT 0,skip INTEGER DEFAULT 0,
      stage TEXT DEFAULT '',retry INTEGER DEFAULT 0);`)
  const read = db.prepare('SELECT * FROM control WHERE id=1')
  const jobs = db.prepare('SELECT * FROM jobs')
  const change = db.prepare(`INSERT INTO jobs(folder,priority,skip) VALUES(?,?,?)
    ON CONFLICT(folder) DO UPDATE SET priority=excluded.priority,skip=excluded.skip,stage=CASE WHEN retry>0 THEN '' ELSE stage END,retry=0`)
  const stage = db.prepare(`INSERT INTO jobs(folder,stage,retry) VALUES(?,?,?)
    ON CONFLICT(folder) DO UPDATE SET stage=excluded.stage,retry=excluded.retry`)
  const done = db.prepare('DELETE FROM jobs WHERE folder=?')
  const beat = db.prepare('UPDATE control SET beat=? WHERE id=1')
  return {
    read:()=>read.get(),
    beat:()=>beat.run(Date.now()),
    jobs:()=>new Map(jobs.all().map(j=>[j.folder,j])),
    set:(folder,status,retry=0)=>stage.run(folder,status,retry),
    done:folder=>done.run(folder),
    reset:()=>db.exec("UPDATE jobs SET stage='' WHERE retry=0"),
    command(action,folder) {
      if (['pause','resume'].includes(action)) {
        db.prepare('UPDATE control SET paused=? WHERE id=1').run(Number(action==='pause'))
      } else if (folder && ['first','skip','retry'].includes(action)) {
        change.run(folder,action==='first'?Date.now():0,Number(action==='skip'))
      } else return false
      return true
    }
  }
}

export function waiting(records,jobs,now=Date.now()) {
  const job = r=>jobs.get(r.folder)
  return records.filter(r=>!r.done && !job(r)?.skip && !(job(r)?.retry>now))
    .sort((a,b)=>(job(b)?.priority||0)-(job(a)?.priority||0))
}
