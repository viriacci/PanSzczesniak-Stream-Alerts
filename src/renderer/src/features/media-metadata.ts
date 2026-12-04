import type {MediaKind} from '../../../shared/library'
export async function mediaMetadata(base:string,id:string,kind:MediaKind):Promise<{duration:number|null;w:number;h:number}>{
 const empty={duration:null,w:0,h:0};if(!id||!base)return empty
 if(kind==='image'){
  const duration=/\.gif$/i.test(id)?window.pssa.gifDuration(id).catch(()=>null):Promise.resolve(null)
  const size=await new Promise<{w:number;h:number}>(resolve=>{const img=new Image(),finish=()=>{clearTimeout(timer);img.onload=null;img.onerror=null;resolve({w:img.naturalWidth,h:img.naturalHeight})};const timer=window.setTimeout(finish,4000);img.onload=finish;img.onerror=finish;img.src=base+'media/'+id})
  return {...size,duration:await duration}
 }
 return new Promise(resolve=>{const el=document.createElement(kind==='video'?'video':'audio');const finish=()=>{clearTimeout(timer);el.onloadedmetadata=null;el.onerror=null;const duration=Number.isFinite(el.duration)&&el.duration>0?Math.ceil(el.duration*1000):null;const size=el instanceof HTMLVideoElement?{w:el.videoWidth,h:el.videoHeight}:{w:0,h:0};el.removeAttribute('src');el.load();resolve({...size,duration})};const timer=window.setTimeout(finish,4000);el.preload='metadata';el.onloadedmetadata=finish;el.onerror=finish;el.src=base+'media/'+id})
}
