import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {heights} from './renditions.js'

const run = promisify(execFile)
const input = ['-protocol_whitelist','file','-format_whitelist','matroska,webm,mov,mp4,m4a,3gp,3g2,mj2']
export function targets(width,height) {
  return heights.filter(h => h < Math.min(width,height))
}

export async function inspect(file) {
  const {stdout} = await run('ffprobe',['-v','error',...input,'-select_streams','V:0',
    '-show_entries','stream=width,height:format=duration','-of','json',file],
    {windowsHide:true,timeout:60000})
  const {streams,format} = JSON.parse(stdout)
  const {width,height} = streams[0]
  if (!(width > 0 && height > 0 && Number(format.duration)>0)) throw new Error('Invalid video')
  return {width,height,duration:Number(format.duration)}
}

export async function encode(file,out,height) {
  const bitrate = {360:800,480:1300,720:2600,1080:5000}[height]
  if (!bitrate) throw new Error('Invalid resolution')
  const scale = 'scale=if(gt(iw\\,ih)\\,-2\\,'+height+'):if(gt(iw\\,ih)\\,'+height+'\\,-2)'
  await run('ffmpeg',['-hide_banner','-nostdin','-v','error','-xerror','-y',...input,
    '-threads','2','-i',file,'-map','0:V:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1',
    '-vf',scale,'-c:v','libx264','-preset','veryfast','-threads','2','-crf','23',
    '-maxrate',bitrate+'k','-bufsize',bitrate*2+'k','-pix_fmt','yuv420p',
    '-c:a','aac','-b:a','128k','-ac','2','-movflags','+faststart',out],
    {windowsHide:true,timeout:24*3600000})
}
