import {resizeDuration,retimeLayer,fitMediaSize,type Scene} from './scene.ts'
// Read GIF block structure, not compressed image data. One complete animation cycle.
export function gifDurationMs(bytes:Uint8Array):number|null{
 if(bytes.length<13||String.fromCharCode(...bytes.slice(0,6))!=='GIF89a'&&String.fromCharCode(...bytes.slice(0,6))!=='GIF87a')return null
 let p=13,delay=0,total=0,frames=0
 if(bytes[10]!&128)p+=3*(2**((bytes[10]!&7)+1))
 const skip=()=>{while(p<bytes.length){const n=bytes[p++]!;if(n===0)return true;p+=n;if(p>bytes.length)return false}return false}
 while(p<bytes.length){
  const tag=bytes[p++]!
  if(tag===0x3b)return frames>1?total:null
  if(tag===0x21){
   const label=bytes[p++]
   if(label===0xf9){if(bytes[p++]!==4||p+5>bytes.length)return null;delay=(bytes[p+1]!+256*bytes[p+2]!)*10;p+=4;if(bytes[p++]!==0)return null}
   else if(!skip())return null
   if(label===0x01)delay=0
  }else if(tag===0x2c){
   if(p+9>bytes.length)return null;const packed=bytes[p+8]!;p+=9
   if(packed&128)p+=3*(2**((packed&7)+1))
   if(p>=bytes.length)return null;p++;if(!skip())return null
   total+=delay<=10?100:delay;delay=0;frames++
  }else return null
 }
 return null
}
export function fitLayerDuration(scene:Scene,id:string,mediaMs:number|null):Scene{
 const layer=scene.layers.find(l=>l.id===id)
 if(!layer||layer.locked||!mediaMs||!Number.isFinite(mediaMs)||mediaMs<0)return scene
 const end=Math.min(120000,layer.start+Math.max(1,Math.ceil(mediaMs-(layer.mediaOffsetMs??0))))
 const next=end>scene.duration?resizeDuration(scene,end):scene
 return {...next,layers:next.layers.map(l=>l.id===id?retimeLayer(l,l.start,Math.max(l.end,end)):l)}
}

export function replaceLayerMedia(scene:Scene,id:string,asset:string,metadata:{duration:number|null;w:number;h:number}):Scene{
 const target=scene.layers.find(l=>l.id===id)
 if(!target||target.locked)return scene
 const size=!target.asset&&metadata.w>0&&metadata.h>0?fitMediaSize(metadata.w,metadata.h,scene.width,scene.height):{}
 // The old trim offset belongs to the old file, not to the replacement.
 const changed=target.asset!==asset
 const updated={...scene,layers:scene.layers.map(l=>l.id===id?{...l,asset,...size,...(changed&&(l.kind==='audio'||l.kind==='video')?{mediaOffsetMs:0}:{}),...(Object.keys(size).length&&l.keyframes?{keyframes:l.keyframes.map(k=>({...k,...size}))}:{})}:l)}
 return fitLayerDuration(updated,id,metadata.duration)
}
