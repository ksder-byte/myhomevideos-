import {timeline,playedMask,drawHeat} from './timeline.js'
import {createCovers} from './covers.js'
import {previewOnHover,stopPreview} from './preview.js'
import {discussion} from './discussion.js'
import {mergePlayed,outcome,recommend,matchesVideo,categoryGroups} from './catalog.js'

const $ = selector => document.querySelector(selector)
const grid = $('#grid'), search = $('#search'), album = $('#album'), category = $('#category')
const watch = $('#watch'), feed = $('#feed'), player = $('#player'), related = $('#related')
const tabs = [...document.querySelectorAll('nav button')]
let items = [], mode = 0, recent = [], selected
const personal = $('#personal')
const tabKey = 'mhv-tab-history'
personal.checked = true
try {
  personal.checked = localStorage.getItem('mhv-use-history') !== 'off'
  const saved = JSON.parse(sessionStorage.getItem(tabKey) || '[]')
  if (personal.checked && Array.isArray(saved)) recent = saved.filter(key => typeof key === 'string').slice(0,100)
} catch {}
const remote = $('#remote')
remote.checked = false
function syncPersonal() {
  remote.disabled = $('#consent').disabled = !personal.checked
}
syncPersonal()
let remoteOrder, controller
async function updateRecommendations() {
  controller?.abort()
  remoteOrder = null
  $('#remoteState').textContent = ''
  if (items.length) render()
  if (!remote.checked || !recent.length || !items.length) return
  const request = new AbortController()
  controller = request
  try {
    const response = await fetch('/api/recommendations?limit=100',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({history:recent}),signal:request.signal,redirect:'error'
    })
    if (!response.ok) throw Error()
    const result = await response.json()
    if (request.signal.aborted) return
    remoteOrder = new Map(result.items.map((item,i) => [item.key,i]))
    render()
  } catch {
    if (!request.signal.aborted) $('#remoteState').textContent = 'Сервер недоступен. Подбор выполняется в браузере.'
  }
}
remote.onchange = updateRecommendations
let profileKey = null
const profileState = $('#profileState')
let consentVersion = 0
let visit
const signals = new Map(), impressions = new Map()
const ignored = new Set()
function options() { return {signals,impressions,ignored,remoteOrder} }
function readStats(key) {
  try {
    const data = JSON.parse((key ? localStorage : sessionStorage).getItem((key || tabKey)+'-stats'))
    for (const [k,v] of data?.signals || []) if (!signals.has(k)) signals.set(k,v)
    for (const [k,v] of data?.impressions || []) if (!impressions.has(k)) impressions.set(k,v)
  } catch {}
}
function persistStats() {
  if (!personal.checked) return
  while (signals.size>100) signals.delete(signals.keys().next().value)
  while (impressions.size>300) impressions.delete(impressions.keys().next().value)
  try {
    const storage = profileKey ? localStorage : sessionStorage
    storage.setItem((profileKey || tabKey)+'-stats',JSON.stringify({signals:[...signals],impressions:[...impressions]}))
  } catch {}
}
if (personal.checked) readStats(null)
function saveVisit(finished=false) {
  if (!visit || !personal.checked) return
  visit.ranges = mergePlayed(visit.ranges,player.played)
  const result = outcome(visit.previous,visit.ranges,player.duration,finished)
  if (result) {
    signals.delete(visit.key)
    signals.set(visit.key,result)
    persistStats()
  }
}
function finishVisit() {
  saveVisit(true)
  visit = null
}
player.addEventListener('pause',()=>saveVisit())
player.addEventListener('ended',finishVisit)
window.addEventListener('pagehide',()=>saveVisit(true))
document.addEventListener('visibilitychange',()=>{ if (document.hidden) saveVisit() })

const exposure = new IntersectionObserver(entries=>{
  for (const {target,intersectionRatio} of entries) {
    clearTimeout(target.exposureTimer)
    if (intersectionRatio<0.5) continue
    target.exposureTimer = setTimeout(()=>{
      if (!target.isConnected || document.hidden || !personal.checked ||
          (grid.contains(target) && (mode!==0 || feed.hidden))) return
      const key = target.dataset.key
      const count = impressions.get(key) || 0
      impressions.delete(key)
      impressions.set(key,count+1)
      exposure.unobserve(target)
      persistStats()
    },1000)
  }
},{threshold:0.5})
function releaseCards(container) {
  for (const card of container.querySelectorAll('.card')) {
    clearTimeout(card.exposureTimer)
    exposure.unobserve(card)
  }
  covers.release(container)
}
try {
  for (const key of JSON.parse(localStorage.getItem('mhv-ignored') || '[]')) ignored.add(key)
} catch {}
$('#restoreHidden').hidden = !ignored.size
function changeHidden(key) {
  if (!key) ignored.clear()
  else if (!ignored.delete(key)) ignored.add(key)
  try { localStorage.setItem('mhv-ignored',JSON.stringify([...ignored])) } catch {}
  $('#restoreHidden').hidden = !ignored.size
  refreshWatch()
  render()
}
$('#restoreHidden').onclick = ()=>changeHidden()
$('#notInterested').onclick = ()=>{ if (selected) changeHidden(selected.key) }

async function enable() {
  if (!personal.checked) return
  const version = ++consentVersion
  try {
    if (!crypto.subtle) throw Error()
    const salt = localStorage.getItem('mhv-salt') || crypto.randomUUID()
    const traits = [salt,navigator.language,Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen.width,screen.height,navigator.hardwareConcurrency]
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(traits)))
    if (version !== consentVersion) return
    const key = 'mhv-profile-'+Array.from(new Uint8Array(digest)).join('-')
    const saved = JSON.parse(localStorage.getItem(key) || localStorage.getItem('mhv-history') || '[]')
    if (Array.isArray(saved)) recent = [...new Set([...recent,...saved])].slice(0,100)
    localStorage.setItem('mhv-salt',salt)
    localStorage.setItem(key,JSON.stringify(recent))
    localStorage.removeItem('mhv-history')
    profileKey = key
    readStats(key)
    persistStats()
    sessionStorage.removeItem(tabKey+"-stats")
    sessionStorage.removeItem(tabKey)
    profileState.textContent = 'Профиль включён'
    $('#consent').hidden = true
    updateRecommendations()
  } catch { profileState.textContent = 'Требуются HTTPS или localhost и доступ к хранилищу браузера.' }
}
$('#consent').onclick = enable
$('#forget').onclick = () => {
  consentVersion++
  recent = []
  visit = null
  signals.clear()
  impressions.clear()
  try { sessionStorage.removeItem(tabKey+"-stats") } catch {}
  remote.checked = false
  profileKey = null
  try { sessionStorage.removeItem(tabKey) } catch {}
  $('#consent').hidden = false
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('mhv-profile-') || ['mhv-salt','mhv-history'].includes(key)) localStorage.removeItem(key)
    profileState.textContent = 'История и профиль очищены'
  } catch { profileState.textContent = 'Не удалось очистить хранилище' }
  updateRecommendations()
}
personal.onchange = () => {
  syncPersonal()
  try { localStorage.setItem('mhv-use-history',personal.checked ? 'on' : 'off') } catch {}
  if (!personal.checked) $('#forget').click()
  else profileState.textContent = ''
}
try { if (personal.checked && localStorage.getItem('mhv-salt')) enable() } catch {}

const covers = createCovers()
const media = item => '/media?key=' + encodeURIComponent(item.key)
document.addEventListener('visibilitychange',stopPreview)
window.addEventListener('blur',stopPreview)
window.addEventListener('pagehide',stopPreview)
const resetTimeline = timeline(player)
const homeTitle = document.title
let feedScroll = 0, suggested = [], loaded = false
history.scrollRestoration = 'manual'
function showMore() {
  const start = related.childElementCount
  related.append(...suggested.slice(start,start+12).map(item=>card(item)))
  $('#nextRelated').hidden = related.childElementCount >= suggested.length
}
$('#nextRelated').onclick = showMore
const plural = new Intl.PluralRules('ru')
const numberFormat = new Intl.NumberFormat('ru')
function viewLabel(count=0) {
  const suffix = {one:'просмотр',few:'просмотра',many:'просмотров'}
  return numberFormat.format(count)+' '+(suffix[plural.select(count)] || 'просмотров')
}
let sendingVote = false
function drawVotes() {
  $('#engagement').hidden = !selected
  if (!selected) return
  for (const [id,value] of [['like',1],['dislike',-1]]) {
    const button = $('#'+id)
    button.disabled = sendingVote
    button.setAttribute('aria-pressed',String(selected.reaction === value))
    button.querySelector('span').textContent = numberFormat.format(selected[id+'s'] || 0)
  }
}
async function vote(value) {
  if (!selected || sendingVote) return
  const item = selected
  const params = new URLSearchParams({key:item.key,value:item.reaction === value ? 0 : value})
  sendingVote = true
  drawVotes()
  $('#voteStatus').textContent = ''
  try {
    const response = await fetch('/api/reactions?'+params,{
      method:'POST',headers:{'X-MHV':'1'},redirect:'error'
    })
    if (!response.ok) throw Error()
    Object.assign(item,await response.json())
    refreshWatch()
    updateRecommendations()
  } catch {
    if (selected === item) $('#voteStatus').textContent = 'Не удалось сохранить оценку. Попробуйте ещё раз.'
  } finally {
    sendingVote = false
    drawVotes()
  }
}
$('#like').onclick = () => vote(1)
$('#dislike').onclick = () => vote(-1)
function refreshWatch() {
  if (!selected) return
  $('#name').textContent = selected.title
  $('#viewCount').textContent = viewLabel(selected.views)
  document.title = selected.title + ' · otsosatmne'
  const hidden = ignored.has(selected.key)
  $('#notInterested').textContent = hidden ? 'Вернуть в рекомендации' : 'Не интересно'
  $('#notInterested').setAttribute('aria-pressed',String(hidden))
  suggested = recommend(items,[selected.key,...recent.filter(k => k !== selected.key)],options())
    .filter(item => item.key !== selected.key)
  releaseCards(related)
  related.replaceChildren()
  $('aside').hidden = !suggested.length
  showMore()
}
function goHome(restore=false) {
  if (location.pathname !== '/') history.pushState(null,'','/')
  route(restore)
}
const quality = $('#quality'), qualityBar = $('#qualityBar'), qualityNote = $('#qualityNote')
let qualityTimer, switching, preferred=''
try { preferred=localStorage.getItem('mhv-quality') || '' } catch {}
function available(item,levels) {
  item.qualities = levels
  const previous = quality.value
  quality.length = 1
  for (const height of levels.slice().sort((a,b) => b-a))
    quality.add(new Option(height+'p',String(height)))
  quality.value = previous
  qualityBar.hidden = !levels.length
}
function watchLevels(item) {
  available(item,item.qualities || [])
  if (preferred && item.qualities.some(h=>String(h)===preferred)) quality.value=preferred
  else if (preferred && item.qualities.length) qualityNote.textContent=preferred+'p недоступно. Включён оригинал.'
  if (item.qualities.length === 4) return
  qualityTimer = setInterval(async () => {
    if (document.hidden) return
    try {
      const response = await fetch('/api/qualities?key='+encodeURIComponent(item.key))
      if (!response.ok) return
      const levels = await response.json()
      if (item !== selected || levels.length <= item.qualities.length) return
      available(item,levels)
      if (levels.length===4) clearInterval(qualityTimer)
    } catch {}
  },60000)
}
function playedSeconds() {
  const ranges = player.played
  let seconds = 0
  for (let i=0;i<ranges.length;i++) seconds += ranges.end(i)-ranges.start(i)
  return seconds
}
let viewing
function collectMoments() {
  if (!selected || !viewing || switching || !Number.isFinite(player.duration)) return
  viewing.ranges=mergePlayed(viewing.ranges,player.played)
  viewing.duration=player.duration
}
function reportMoments(state=viewing) {
  if (!state?.counted) return
  const mask=playedMask(state.ranges,state.duration)
  if (!mask.includes('1') || state.mask===mask) return
  state.mask=mask
  fetch(state.url,{method:'POST',headers:{'X-MHV':'1','X-Playback':state.counted,'X-Segments':mask},keepalive:true,redirect:'error'})
    .then(r=>{ if (!r.ok && state.mask===mask) state.mask=null })
    .catch(()=>{ if (state.mask===mask) state.mask=null })
}
function flushMoments() {
  collectMoments()
  reportMoments()
}
function startMoments(item) {
  const state=viewing
  state.url='/api/views/moments?key='+encodeURIComponent(item.key)
  fetch(state.url).then(r=>r.ok?r.json():null).then(bins=>{
    if (state!==viewing) return
    state.bins=bins
    drawHeat(player,bins)
  }).catch(()=>{})
}
player.addEventListener('loadedmetadata',()=>drawHeat(player,viewing?.bins))
player.addEventListener('pause',flushMoments)
player.addEventListener('ended',flushMoments)
window.addEventListener('pagehide',flushMoments)
document.addEventListener('visibilitychange',()=>{ if (document.hidden) flushMoments() })
setInterval(()=>{ if (!player.paused) flushMoments() },15000)
async function countView() {
  if (!selected || !viewing || viewing.sent || switching || !Number.isFinite(player.duration) || player.duration<=0) return
  if (viewing.elapsed+playedSeconds() < Math.min(10,player.duration/2)) return
  const visit = viewing, item = selected
  visit.sent = true
  try {
    const response = await fetch('/api/views?key='+encodeURIComponent(item.key),{
      method:'POST',headers:{'X-MHV':'1'},keepalive:true,redirect:'error'
    })
    if (!response.ok) return
    const {views,playback} = await response.json()
    visit.counted=playback
    if (visit===viewing) collectMoments()
    reportMoments(visit)
    item.views = Math.max(item.views || 0,views)
    if (item === selected) $('#viewCount').textContent = viewLabel(item.views)
    else if (!feed.hidden) render()
  } catch {}
}
player.addEventListener('timeupdate',countView)
player.addEventListener('ended',countView)
function changeQuality() {
  if (!selected) return
  saveVisit()
  flushMoments()
  if (!switching) viewing.elapsed += playedSeconds()
  const state = switching || {time:player.currentTime,playing:!player.paused && !player.ended,rate:player.playbackRate}
  switching = state
  $('#error').textContent = ''
  player.onloadedmetadata = () => {
    player.onloadedmetadata = null
    player.currentTime = Math.min(state.time,player.duration || state.time)
    player.playbackRate = state.rate
    switching = null
  }
  player.src = media(selected)+(quality.value ? '&quality='+quality.value : '')
  if (state.playing) player.play().catch(() => {})
}
quality.onchange = () => {
  preferred=quality.value
  try { localStorage.setItem('mhv-quality',preferred) } catch {}
  qualityNote.textContent = ''
  changeQuality()
}
function route(restore=true) {
  if (!loaded) return
  stopPreview()
  resetTimeline()
  const watching = location.pathname === '/watch'
  if (watching && !feed.hidden) feedScroll = window.scrollY
  const key = new URLSearchParams(location.search).get('key')
  flushMoments()
  drawHeat(player,null)
  finishVisit()
  selected = watching ? items.find(item => item.key === key) : null
  drawVotes()
  $('#voteStatus').textContent = ''
  shuffle.hidden = watching
  watch.hidden = !watching
  feed.hidden = watching
  clearInterval(qualityTimer)
  viewing = {elapsed:0,sent:false,ranges:[]}
  switching = player.onloadedmetadata = null
  qualityBar.hidden = true
  quality.value = qualityNote.textContent = ''
  player.pause()
  player.removeAttribute('src')
  player.load()
  $('#error').textContent = ''
  if (!selected) {
    discussion(null)
    releaseCards(related)
    related.replaceChildren()
    if (watching) {
      $('#name').textContent = document.title = 'Видео не найдено'
      player.hidden = $('#discussion').hidden = $('aside').hidden = true
    } else {
      document.title = homeTitle
      updateRecommendations()
      if (mode === 3) loadTrends()
    }
    window.scrollTo(0,!watching && restore ? feedScroll : 0)
    return
  }
  player.hidden = $('#discussion').hidden = false
  window.scrollTo(0,0)
  const item = selected
  refreshWatch()
  discussion(item.key,item,(kind,tag) => {
    category.value = kind === 'category' ? tag.toLowerCase() : ''
    search.value = kind === 'category' ? '' : (kind === 'actor' ? '@' : '#')+tag
    album.value = ''
    tabs[0].click()
  },() => {
    updateCategories()
    refreshWatch()
    updateRecommendations()
  })
  watchLevels(item)
  startMoments(item)
  player.src = media(item)+(quality.value ? '&quality='+quality.value : '')
  player.play().catch(() => {})
}
window.addEventListener('popstate',() => route())
$('#backFeed').onclick = event => {
  event.preventDefault()
  goHome(true)
}
player.onplaying = () => {
  if (!selected || !personal.checked) return
  visit ||= {key:selected.key,previous:signals.get(selected.key),ranges:[]}
  recent = [selected.key,...recent.filter(key => key !== selected.key)].slice(0,100)
  try {
    if (profileKey) localStorage.setItem(profileKey,JSON.stringify(recent))
    else sessionStorage.setItem(tabKey,JSON.stringify(recent))
  } catch {}
}
player.onerror = () => {
  if (!selected || !player.hasAttribute("src")) return
  if (quality.value) {
    quality.value = ''
    qualityNote.textContent = 'Версия недоступна. Включён оригинал.'
    changeQuality()
    return
  }
  switching = player.onloadedmetadata = null
  $('#error').textContent = 'Не удалось воспроизвести видео. Проверьте формат файла и доступ к S3.'
}
function card(item,trendCount) {
  const button = document.createElement('a')
  button.href = '/watch?key='+encodeURIComponent(item.key)
  button.className = 'card'
  button.dataset.key = item.key
  if (personal.checked && (selected || mode===0)) exposure.observe(button)
  button.innerHTML = '<span class="art"><span class="play">▶</span></span><b></b><small></small>'
  const art = button.firstChild
  art.style.setProperty('--h',[...item.key].reduce((n,c) => (n*31+c.codePointAt(0))%360,0))
  if (recent.includes(item.key)) art.classList.add('watched')
  covers.attach(art,media(item),item.cover,item.frame)
  button.querySelector('b').textContent = item.title
  const stats = button.querySelector('small')
  const views = document.createElement('span')
  views.className = 'views'
  views.textContent = trendCount === undefined ? viewLabel(item.views) :
    viewLabel(trendCount)+' за '+(days === 1 ? '24 ч' : days+' дн.')
  stats.append(views,' · '+item.album+' · '+
    new Date(item.date).toLocaleDateString('ru',{day:'numeric',month:'short',year:'numeric'}))
  if (item.category) {
    const badge = document.createElement('span')
    badge.className = 'category'
    badge.textContent = item.category
    art.append(badge)
  }
  if (item.actors?.length) {
    const cast = document.createElement('small')
    cast.textContent = item.actors.join(', ')
    cast.className = 'cast'
    button.append(cast)
  }
  previewOnHover(button,art,media(item))
  button.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return
    event.preventDefault()
    history.pushState(null,'',button.href)
    route()
  }
  return button
}

function status(message) {
  $('#state').hidden = !message
  $('#state p').textContent = message
  $('#retry').hidden = !message
}
const moreFeed = $('#moreFeed'), shuffle = $('#shuffle'), period = $('#period')
let matches = [], limit = 24, filterKey = '', days = 7, trends = new Map(), trendState = '', trendVersion = 0
let lastRandom
async function loadTrends() {
  const version = ++trendVersion
  trendState = 'loading'
  if (mode === 3 && !feed.hidden && !trends.size) render()
  try {
    const result = await fetch('/api/trends?days='+days)
    if (!result.ok) throw Error()
    const rows = await result.json()
    if (version !== trendVersion) return
    trends = new Map(rows.map(row=>[row.key,row.views]))
    trendState = 'ready'
  } catch {
    if (version !== trendVersion) return
    trends.clear()
    trendState = 'failed'
  }
  if (mode === 3 && !feed.hidden) render()
}
for (const button of period.children) button.onclick = () => {
  days = Number(button.dataset.days)
  for (const option of period.children) option.setAttribute('aria-pressed',String(option === button))
  trends.clear()
  loadTrends()
}
function appendCards() {
  const start = grid.childElementCount
  const batch = matches.slice(start,limit)
  grid.append(...batch.map(item => card(item,mode===3 ? trends.get(item.key) : undefined)))
  moreFeed.hidden = grid.childElementCount >= matches.length
}
function moreCards() {
  if (feed.hidden || moreFeed.hidden) return
  limit += 24
  appendCards()
}
moreFeed.onclick = moreCards
const scrollObserver = new IntersectionObserver(entries=>{
  if (entries.some(entry=>entry.isIntersecting)) moreCards()
},{rootMargin:'500px 0px'})
scrollObserver.observe(moreFeed)
shuffle.onclick = () => {
  const pool = matches.filter(item=>item !== selected && item !== lastRandom)
  const choices = pool.length ? pool : matches.filter(item=>item !== selected)
  if (!choices.length) return
  lastRandom = choices[Math.floor(Math.random()*choices.length)]
  history.pushState(null,'','/watch?key='+encodeURIComponent(lastRandom.key))
  route()
}
function render() {
  stopPreview()
  if (feed.hidden) return
  period.hidden = mode !== 3
  $('#feed h1').textContent = ['Рекомендации','Новые видео','История просмотров','Тренды'][mode]
  const byKey = new Map(items.map(item => [item.key,item]))
  let list = items
  if (mode === 3) list = [...trends.keys()].map(key=>byKey.get(key)).filter(Boolean)
  if (mode === 2) list = recent.map(key => byKey.get(key)).filter(Boolean)
  if (mode === 0) list = recommend(items,recent,options())
  const query = search.value.trim().toLowerCase()
  syncTile()
  const signature = JSON.stringify([mode,days,album.value,category.value,query])
  if (signature !== filterKey) limit = 24
  filterKey = signature
  matches = list.filter(item => (!album.value || item.album === album.value) &&
    (!category.value || (item.category?.toLowerCase() || '*') === category.value) && matchesVideo(item,query))
  releaseCards(grid)
  grid.replaceChildren()
  appendCards()
  shuffle.disabled = !matches.length
  if (mode === 3 && !list.length) {
    status(trendState==='loading' ? 'Загружаем тренды…' : trendState==='failed' ?
      'Не удалось загрузить тренды.' : 'За этот период ещё нет просмотров.')
    $('#retry').hidden = trendState==='loading'
    return
  }
  status(matches.length ? '' : !items.length ? 'В выбранной папке S3 пока нет видео.' :
    mode===0 && !list.length && ignored.size ? 'Все рекомендации скрыты. Вернуть видео можно в настройках.' :
    !list.length ? 'Здесь появятся просмотренные видео.' : 'Ничего не найдено. Измените запрос или альбом.')
}

const tiles = $('#tiles')
const prev = $('#prevCategory'), next = $('#nextCategory')
function scrollControls() {
  const overflow = tiles.scrollWidth - tiles.clientWidth
  prev.hidden = next.hidden = overflow < 2
  prev.disabled = tiles.scrollLeft < 2
  next.disabled = tiles.scrollLeft >= overflow - 2
}
tiles.onscroll = scrollControls
new ResizeObserver(scrollControls).observe(tiles)
for (const arrow of [prev,next]) {
  arrow.onclick = () => tiles.scrollBy({left:(arrow === prev ? -1 : 1)*tiles.clientWidth*0.8,
    behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'})
}
function syncTile() {
  const old = tiles.querySelector('[aria-pressed="true"]')
  if (old?.value === category.value) return
  const chosen = tiles.children[category.selectedIndex]
  old?.setAttribute('aria-pressed','false')
  if (!chosen) return
  chosen.setAttribute('aria-pressed','true')
  const x = chosen.offsetLeft
  if (x < tiles.scrollLeft || x + chosen.offsetWidth > tiles.scrollLeft + tiles.clientWidth)
    tiles.scrollLeft = x - (tiles.clientWidth - chosen.offsetWidth)/2
}
function categoryTile(group) {
  const tile = document.createElement('button')
  tile.value = group.key
  tile.setAttribute('aria-pressed','false')
  tile.title = group.name+' · '+group.count+' видео'
  const icon = document.createElement('span')
  icon.className = 'tileIcon'
  icon.setAttribute('aria-hidden','true')
  if (group.key) {
    icon.textContent = group.name.slice(0,1).toUpperCase()
    const hue = [...group.key].reduce((n,c) => (n*31+c.codePointAt(0))%360,0)
    tile.style.setProperty('--tone',hue)
  }
  tile.append(icon)
  if (group.cover) covers.attach(tile,media(group.cover),group.cover.cover,group.cover.frame)
  const name = document.createElement('strong')
  name.textContent = group.name
  const count = document.createElement('small')
  count.textContent = group.count+' видео'
  tile.append(name,count)
  tile.onclick = () => {
    category.value = group.key
    render()
  }
  return tile
}

function updateCategories() {
  const previous = category.value
  const groups = categoryGroups(items)
  category.length = 1
  for (const group of groups.slice(1)) category.add(new Option(group.name,group.key))
  category.value = groups.some(group => group.key === previous) ? previous : ''
  $('#categoryRail').hidden = !items.length
  covers.release(tiles)
  tiles.replaceChildren(...groups.map(categoryTile))
  syncTile()
  scrollControls()
}

async function load() {
  $('#retry').hidden = true
  $('#state p').textContent = 'Загружаем видео…'
  try {
    const first = await fetch('/api/recommendations?limit=100').catch(() => null)
    const page = first?.ok ? await first.json() : null
    if (page && page.nextOffset === null) items = page.items
    else {
      const response = await fetch('/api/feed')
      if (!response.ok) return status(await response.text())
      items = await response.json()
    }
    items.sort((a,b) => b.date-a.date)
    updateCategories()
    album.length = 1
    for (const name of new Set(items.map(item => item.album))) album.add(new Option(name,name))
    tabs.forEach((tab,i) => tab.onclick = () => {
      mode = i
      tabs.forEach(t => t.classList.toggle('active',t === tab))
      if (feed.hidden) goHome()
      else {
        render()
        if (mode === 3) loadTrends()
      }
    })
    search.oninput = category.onchange = album.onchange = render
    loaded = true
    route(false)
  } catch { status('Не удалось получить видео. Проверьте соединение.') }
}
$('#find').onsubmit = event => {
  event.preventDefault()
  if (feed.hidden) goHome()
  else if (items.length) render()
  search.blur()
}
$('#retry').onclick = () => mode === 3 ? loadTrends() : load()
load()

function heartbeat() {
  if (document.hidden && player.paused) return
  fetch('/api/pulse',{method:'POST',headers:{'X-MHV':'1','X-Playing':player.paused?'0':'1'}}).catch(()=>{})
}
heartbeat()
setInterval(heartbeat,30000)
document.addEventListener('visibilitychange',heartbeat)
player.addEventListener('play',heartbeat)
player.addEventListener('pause',heartbeat)
