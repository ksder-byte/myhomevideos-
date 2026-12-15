function clock(seconds) {
  const value = Math.max(0,Math.floor(seconds))
  const pad = n => String(n).padStart(2,'0')
  return (value>=3600 ? Math.floor(value/3600)+':' : '')+pad(Math.floor(value/60)%60)+':'+pad(value%60)
}

export function playedMask(ranges,duration) {
  if (!Number.isFinite(duration) || duration<=0) return ''
  const step=duration/60
  return Array.from({length:60},(_,i)=>{
    const seconds=ranges.reduce((sum,[a,b])=>sum+Math.max(0,Math.min(b,(i+1)*step)-Math.max(a,i*step)),0)
    return seconds>=step/2?'1':'0'
  }).join('')
}

export function drawHeat(player,bins) {
  const heat=document.querySelector('#heat')
  heat.replaceChildren()
  heat.hidden=true
  if (!Array.isArray(bins) || bins.length!==60 || !Number.isFinite(player.duration) ||
      !player.duration || Math.max(...bins)===Math.min(...bins)) return
  heat.hidden=false
  bins.forEach((value,i)=>{
    const bar=document.createElement('button')
    const time=player.duration*i/60
    const peak=value>=90
    bar.style.height=value+'%'
    bar.disabled=!value
    bar.classList.toggle('peak',peak)
    bar.title=(peak?'Популярный момент':'Перейти')+' · '+clock(time)
    bar.setAttribute('aria-label',bar.title)
    if (!peak || bins[i-1]>=90) bar.tabIndex=-1
    bar.onclick=()=>{ player.currentTime=time }
    heat.append(bar)
  })
}

function gestures(player) {
  const hint=document.querySelector('#jump')
  let start,last,timer
  function reset() {
    start=last=null
    clearTimeout(timer)
    hint.hidden=true
  }
  player.addEventListener('touchcancel',reset)
  player.addEventListener('touchstart',event=>{
    if (event.touches.length!==1) return reset()
    const {clientX:x,clientY:y}=event.touches[0]
    const rect=player.getBoundingClientRect()
    const pos=(x-rect.left)/rect.width
    if (y>rect.bottom-52 || (pos>0.4 && pos<0.6)) return reset()
    start={x,y,side:pos<0.5?-1:1,at:performance.now(),paused:player.paused}
  },{passive:true,capture:true})
  player.addEventListener('touchend',event=>{
    const tap=start
    start=null
    if (!tap || event.touches.length || !Number.isFinite(player.duration)) return reset()
    const end=event.changedTouches[0]
    if (performance.now()-tap.at>260 || Math.hypot(end.clientX-tap.x,end.clientY-tap.y)>18) return reset()
    if (!last || tap.at-last.at>350 || last.side!==tap.side || Math.hypot(last.x-tap.x,last.y-tap.y)>52) {
      last=tap
      return
    }
    event.preventDefault()
    const paused=last.paused
    last=null
    const target=Math.min(player.duration,Math.max(0,player.currentTime+tap.side*10))
    player.currentTime=target
    if (paused) player.pause()
    else if (player.paused && target<player.duration) player.play().catch(()=>{})
    hint.classList.toggle('forward',tap.side>0)
    hint.textContent=tap.side>0?'+10 с':'−10 с'
    hint.hidden=false
    clearTimeout(timer)
    timer=setTimeout(()=>{hint.hidden=true},700)
  },{passive:false,capture:true})
  return reset
}

export function timeline(player) {
  const resetGestures=gestures(player)
  try {
    const saved=JSON.parse(localStorage.getItem('mhv-volume'))
    if (saved && Number.isFinite(saved.level) && saved.level>=0 && saved.level<=1) {
      player.volume=saved.level
      player.muted=saved.muted===true
    }
  } catch {}
  player.addEventListener('volumechange',()=>{
    try { localStorage.setItem('mhv-volume',JSON.stringify({level:player.volume,muted:player.muted})) } catch {}
  })
  const bar = document.querySelector('#timeline')
  const slider = bar.querySelector('input')
  const tip = bar.querySelector('#thumb')
  const preview = tip.querySelector('video')
  const label = tip.querySelector('span')
  const elapsed = bar.querySelector('#elapsed')
  const duration = bar.querySelector('#length')
  let timer, release, dragging = false, target = 0

  function clear() {
    clearTimeout(release)
    preview.removeAttribute('src')
    preview.load()
    preview.style.opacity = '0'
  }
  function hide() {
    tip.hidden = true
    clearTimeout(timer)
    timer = null
    clearTimeout(release)
    release = setTimeout(clear,3000)
  }
  function reset() {
    resetGestures()
    dragging = false
    bar.hidden = true
    hide()
    clear()
  }
  function paint(time) {
    elapsed.textContent = clock(time)
    slider.value = time
    slider.setAttribute('aria-valuetext',clock(time))
    slider.style.setProperty('--pos',(time/player.duration*100)+'%')
  }
  function sync() {
    if (!Number.isFinite(player.duration) || player.duration<=0) return
    bar.hidden = false
    duration.textContent = clock(player.duration)
    slider.max = player.duration
    slider.step = '0.1'
    if (!dragging) paint(player.currentTime)
  }
  function sample() {
    if (tip.hidden) return
    if (!preview.hasAttribute('src')) {
      preview.src = player.getAttribute('src')
      return
    }
    if (preview.readyState>=1 && !preview.seeking)
      preview.currentTime = Math.max(0,Math.min(target,preview.duration-0.05))
  }
  function show(fraction) {
    if (bar.hidden) return
    clearTimeout(release)
    target = player.duration*fraction
    label.textContent = clock(target)
    tip.hidden = false
    const width = slider.clientWidth
    tip.style.left = Math.max(0,Math.min(width-tip.offsetWidth,width*fraction-tip.offsetWidth/2))+'px'
    if (!timer) timer = setTimeout(() => {
      timer = null
      sample()
    },120)
  }
  preview.onloadedmetadata = sample
  preview.onseeked = () => {
    preview.style.opacity = '1'
    if (Math.abs(preview.currentTime-target)>0.25 && target<preview.duration) sample()
  }
  preview.onerror = () => { preview.style.opacity = '0' }
  slider.onpointermove = event => {
    if (dragging) return
    const rect = slider.getBoundingClientRect()
    show(Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)))
  }
  slider.onpointerdown = event => {
    dragging = true
    slider.setPointerCapture(event.pointerId)
  }
  slider.oninput = () => {
    const time = slider.valueAsNumber
    paint(time)
    show(time/player.duration)
  }
  slider.onchange = () => { player.currentTime = slider.valueAsNumber; hide() }
  slider.onpointerup = () => { dragging = false; hide() }
  slider.onpointercancel = () => { dragging = false; hide(); sync() }
  slider.onpointerleave = () => { if (!dragging) hide() }
  slider.onblur = hide
  for (const event of ['timeupdate','durationchange','loadedmetadata']) player.addEventListener(event,sync)
  player.addEventListener('emptied',reset)
  return reset
}
