export function frameTime(duration,random=Math.random) {
  if (!Number.isFinite(duration) || duration <= 0) return null
  return duration * (0.1 + 0.8 * random())
}

// Drawing directly to canvas works with signed cross-origin media without
// reading its pixels back or requiring a public S3 bucket.
function extract(src,position,seconds) {
  return new Promise(resolve => {
    const video = document.createElement('video')
    const timer = setTimeout(() => finish(null),15000)
    function finish(frame) {
      clearTimeout(timer)
      video.onerror = video.onloadedmetadata = video.onseeked = null
      video.removeAttribute('src')
      video.load()
      resolve(frame)
    }
    video.muted = video.playsInline = true
    video.preload = 'metadata'
    video.onerror = () => finish(null)
    video.onloadedmetadata = () => {
      const time = seconds == null ? frameTime(video.duration,() => position) : Math.max(0,Math.min(seconds,video.duration-0.05))
      if (time === null) return finish(null)
      video.currentTime = time
    }
    video.onseeked = () => {
      const {videoWidth:w,videoHeight:h} = video
      if (!w || !h) return finish(null)
      const scale = Math.min(1,480/w,360/h)
      const frame = document.createElement('canvas')
      frame.width = Math.max(1,Math.round(w*scale))
      frame.height = Math.max(1,Math.round(h*scale))
      try {
        frame.getContext('2d').drawImage(video,0,0,frame.width,frame.height)
        finish(frame)
      } catch { finish(null) }
    }
    video.src = src
  })
}

export function createCovers() {
  const positions = new Map(), frames = new Map(), pending = new Map()
  const sources = new WeakMap(), queue = new Set()
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (isIntersecting && target.isConnected) queue.add(target)
      else queue.delete(target)
    }
    pump()
  },{rootMargin:'160px'})
  function draw(target,frame) {
    if (!target.isConnected || !frame) return
    const canvas = document.createElement('canvas')
    canvas.width = frame.width
    canvas.height = frame.height
    canvas.setAttribute('aria-hidden','true')
    canvas.getContext('2d').drawImage(frame,0,0)
    target.prepend(canvas)
    target.classList.add('covered')
  }
  function pump() {
    for (const target of queue) {
      const src = sources.get(target)
      if (!target.isConnected || !src) {
        queue.delete(target)
        continue
      }
      if (!frames.has(src) && !pending.has(src) && pending.size >= 2) continue
      queue.delete(target)
      observer.unobserve(target)
      if (frames.has(src)) {
        draw(target,frames.get(src))
        continue
      }
      if (!pending.has(src)) {
        if (!positions.has(src)) positions.set(src,Math.random())
        pending.set(src,extract(src,positions.get(src),new URL(src,location.href).searchParams.get('frame')).then(frame => {
          pending.delete(src)
          if (frame) {
            frames.set(src,frame)
            if (frames.size > 64) frames.delete(frames.keys().next().value)
          }
          pump()
          return frame
        }))
      }
      pending.get(src).then(frame => draw(target,frame))
    }
  }
  function observe(target,src) {
    sources.set(target,src)
    observer.observe(target)
  }
  function attach(target,src,hasImage,seconds) {
    if (Number.isFinite(seconds)) return observe(target,src+'&frame='+seconds)
    if (!hasImage) return observe(target,src)
    const img = new Image()
    img.alt = ''
    img.loading = 'lazy'
    img.onload = () => target.classList.add('covered')
    img.onerror = () => {
      img.remove()
      if (target.isConnected) observe(target,src)
    }
    img.src = src+'&cover=1'
    target.prepend(img)
  }
  function release(container) {
    for (const target of container.querySelectorAll('.art,button')) {
      observer.unobserve(target)
      queue.delete(target)
      sources.delete(target)
    }
  }
  return {attach,release}
}
