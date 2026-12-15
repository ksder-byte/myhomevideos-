const $ = s=>document.querySelector(s)
const selected = new Set()
let timer,version=0,items=[],report,enabled=false
const fmt = n=>n.toLocaleString('ru')
function node(tag,text) {
  const el=document.createElement(tag)
  el.textContent=text
  return el
}
async function request(data,url='/api/moderation?dashboard=1&type=tags') {
  const response = await fetch(url,data ? {method:'POST',headers:{'Content-Type':'application/json','X-MHV':'1'},body:JSON.stringify(data)} : {})
  if (response.status===403) { location.reload(); throw Error('Войдите снова') }
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
function chart() {
  if (!report) return
  const key=$('#measure').value, series=report.series.slice(-Number($('#interval').value))
  const max=Math.max(1,...series.map(d=>d[key]))
  $('#bars').replaceChildren(...series.map(d=>{
    const bar=node('div','')
    const label=d.date+' · '+fmt(d[key])
    bar.title=label
    bar.tabIndex=0
    bar.setAttribute('aria-label',label)
    bar.onfocus=bar.onmouseenter=()=>$('#range').textContent=label
    bar.onblur=bar.onmouseleave=summary
    bar.style.height=Math.max(2,100*d[key]/max)+'%'
    return bar
  }))
  function summary() {
    $('#range').textContent=series[0].date+' — '+series.at(-1).date+' · всего '+fmt(series.reduce((a,d)=>a+d[key],0))
  }
  summary()
}
$('#measure').onchange=$('#interval').onchange=chart
function metric(label,value) {
  const card=node('div','')
  card.append(node('small',label),node('strong',value))
  return card
}
function bytes(n) {
  const level=Math.min(4,Math.floor(Math.log(Math.max(1,n))/Math.log(1024)))
  return (n/1024**level).toLocaleString('ru',{maximumFractionDigits:2})+' '+['Б','КиБ','МиБ','ГиБ','ТиБ'][level]
}
function draw() {
  const {series,online,playing,storage:s,queue:q,pending,cdn}=report
  const today=series.at(-1)
  $('#totals').replaceChildren(metric('Онлайн',online),metric('Смотрят видео',playing),
    metric('Визиты сегодня',fmt(today.visits)),metric('Просмотры сегодня',fmt(today.hits)))
  chart()
  $('#storage').replaceChildren(metric('Объектов S3',fmt(s.objects)),metric('Всего в префиксе',bytes(s.bytes)),
    metric('Исходные видео',bytes(s.originals)),metric('Копии и служебные',bytes(s.copies)),
    metric(cdn?'CDN сегодня':'CDN отключена',fmt(today.cdn)),metric('Напрямую сегодня',fmt(today.direct)))
  $('#jobCount').textContent='· '+pending.length
  $('#worker').textContent=!q?'Общая очередь не подключена':(Date.now()-q.beat<50000?'Обработчик на связи':'Нет связи с обработчиком')+(q.paused?' · пауза':'')
  const pause=$('#pauseQueue')
  pause.hidden=!q
  pause.textContent=q?.paused?'Продолжить':'Приостановить'
  pause.onclick=()=>command(q.paused?'resume':'pause')
  const titles=new Map(items.map(item=>[item.key,item.title]))
  $('#jobs').replaceChildren(...pending.map(job=>{
    const row=node('div','')
    const busy=job.stage && !job.retry
    const status=busy?job.stage:job.skip?'Пропущено':job.retry?'Повтор после '+new Date(job.retry).toLocaleTimeString('ru'):job.priority?'В начале очереди':'Ожидает'
    row.append(node('b',titles.get(job.key)||job.key),node('small',status+' · '+(job.qualities.join('p, ')+(job.qualities.length?'p':'нет копий'))))
    function action(text,cmd) {
      const button=node('button',text)
      button.onclick=()=>command(cmd,job.key)
      row.append(button)
    }
    if (q && !busy) {
      if (job.skip || job.retry) action(job.skip?'Вернуть':'Повторить','retry')
      else action('В начало','first')
      if (!job.skip) action('Пропустить','skip')
    }
    return row
  }))
}
async function command(command,key) {
  try { await request({action:'queue',command,key}); await load() }
  catch(e) { $('#deskStatus').textContent=e.message }
}
function filtered() {
  const query=$('#filterVideos').value.toLowerCase().trim()
  return items.filter(i=>[i.title,i.key,i.category,...i.tags].join(' ').toLowerCase().includes(query))
}
function count() { $('#chosen').textContent='Выбрано '+selected.size+' / 100' }
function videos() {
  count()
  $('#videoRows').replaceChildren(...filtered().map(i=>{
    const row=node('div',''), box=node('input',''), label=node('label','')
    box.type='checkbox'
    box.checked=selected.has(i.key)
    box.onchange=()=>{
      if (box.checked && selected.size>=100) { box.checked=false; return }
      if (box.checked) selected.add(i.key)
      else selected.delete(i.key)
      count()
    }
    label.append(box,document.createTextNode(i.title))
    const link=node('a','Выбрать кадр ↗')
    link.href='/watch?key='+encodeURIComponent(i.key)
    link.target='_blank'
    link.rel='noopener'
    row.append(label,link,node('small',[i.key,i.category,...i.tags].filter(Boolean).join(' · ')))
    return row
  }))
}
$('#filterVideos').oninput=videos
$('#choose').onclick=()=>{ for(const item of filtered()) if(selected.size<100) selected.add(item.key); videos() }
$('#clearSelection').onclick=()=>{ selected.clear(); videos() }
$('#categoryMode').onchange=()=>{ $('#bulkCategory').hidden=$('#categoryMode').value!=='set' }
$('#bulk').onsubmit=async e=>{
  e.preventDefault()
  const status=$('#bulkStatus'),mode=$('#categoryMode').value
  const split=s=>$(s).value.split(',').map(t=>t.trim()).filter(Boolean)
  const data={action:'bulk',keys:[...selected],add:split('#plus'),remove:split('#minus')}
  if (mode!=='keep') data.category=mode==='clear'?null:$('#bulkCategory').value.trim()
  if (!selected.size || (!data.add.length && !data.remove.length && mode==='keep') || data.category==='') {
    status.textContent='Выберите видео и заполните изменения'
    return
  }
  if (!confirm('Применить изменения к видео ('+selected.size+')?')) return
  const button=$('#bulk button')
  button.disabled=true
  try {
    await request(data)
    status.textContent='Обновлено видео · '+data.keys.length
    selected.clear()
    $('#bulk').reset()
    $('#categoryMode').onchange()
    await load(true)
  } catch(e) { status.textContent=e.message }
  finally { button.disabled=false }
}
async function load(catalog=false) {
  if (!enabled) return
  const v=++version
  try {
    const [stats,feed]=await Promise.all([request(),catalog?request(null,'/api/feed'):null])
    if (v!==version) return
    report=stats
    if (feed) { items=feed; videos() }
    draw()
    $('#deskStatus').textContent='Обновлено в '+new Date().toLocaleTimeString('ru')
  } catch(e) { if (v===version) $('#deskStatus').textContent=e.message }
}
$('#refreshDesk').onclick=()=>load(true)
export function toggle(value) {
  if (enabled===value) return
  enabled=value
  clearInterval(timer)
  version++
  if (!enabled) {
    selected.clear()
    items=[]
    report=null
    for (const id of ['videoRows','jobs','totals','storage','bars','range','worker','jobCount','deskStatus','bulkStatus']) $('#'+id).replaceChildren()
    $('#bulk').reset()
    return
  }
  load(true)
  timer=setInterval(()=>{ if(!document.hidden) load() },20000)
}
