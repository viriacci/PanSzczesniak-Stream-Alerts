import {nextSceneFrame} from '../src/shared/scene-schedule.ts'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeLayer,parseScene,resizeDuration,snap,type Scene} from '../src/shared/scene.ts'
import {sceneForRule,titleStyle} from '../src/shared/scene-legacy.ts'
import {defaultRule,parseRule,normalizeLayout} from '../src/shared/alerts.ts'
import {createScenePlayer} from '../src/shared/scene-player.ts'
import {openDatabase} from '../src/main/database/index.ts'
import {saveRule,rules,saveScene} from '../src/main/alerts/store.ts'
const fixture=():Scene=>({version:1,width:1920,height:1080,duration:5000,layers:[makeLayer('text','text-1',5000)]})
test('scene schema roundtrips and rejects duplicate ids, invalid timeline and unsafe assets',()=>{
 const s=fixture();assert.deepEqual(parseScene(s),s)
 assert.throws(()=>parseScene({...s,layers:[s.layers[0],s.layers[0]]}))
 assert.throws(()=>parseScene({...s,layers:[{...s.layers[0],end:6000}]}))
 assert.throws(()=>parseScene({...s,layers:[{...makeLayer('video','v',5000),asset:'../../secret.mp4'}]}))
 assert.throws(()=>parseScene({...s,layers:[{...makeLayer('image','v',5000),asset:'a'.repeat(64)+'.mp4'}]}))
 assert.throws(()=>parseScene({...s,layers:[{...s.layers[0],font:'Arial; color:red'}]}))
})
test('legacy rule converts to scene with original media, text, geometry and duration',()=>{
 const rule={...defaultRule('raid'),duration:7,image:'a'.repeat(64)+'.gif',audio:'b'.repeat(64)+'.mp3'}
 const scene=sceneForRule(rule)
 assert.equal(scene.duration,7000)
 assert.deepEqual(scene.layers.map(l=>l.kind),['image','text','audio'])
 assert.equal(scene.layers[0]?.asset,rule.image)
 assert.equal(scene.layers[1]?.text,'{alert}')
 assert.deepEqual(parseScene(scene),scene)
})
test('scene duration is authoritative; saved rules roundtrip without SQL migration',()=>{
 const db=openDatabase(':memory:')
 try{const scene=fixture(),rule={...defaultRule('raid'),duration:2,scene};assert.equal(parseRule(rule).duration,5);saveRule(db,rule);assert.deepEqual(rules(db).find(r=>r.key==='raid')?.scene,scene)}finally{db.close()}
})
test('shortening timeline keeps each layer valid and snapping bounded',()=>{
 const scene=fixture();scene.layers.push({...makeLayer('shape','shape',5000),start:4500})
 const smaller=resizeDuration(scene,1000)
 assert.equal(smaller.layers[1]?.start,999);assert.equal(smaller.layers[1]?.end,1000);assert.deepEqual(parseScene(smaller),smaller)
 assert.equal(snap(101,true),100);assert.equal(snap(-10,true),0);assert.equal(snap(49.3,true),50)
})
test('shared player source serializes as standalone browser JS',()=>{
 const source=createScenePlayer.toString()
 assert.equal(typeof new Function('return ('+source+')')(),'function')
})

test('saving scene preserves the latest alert settings',()=>{
 const db=openDatabase(':memory:')
 try{saveRule(db,{...defaultRule('raid'),enabled:true,priority:9,volume:32,template:'New {user}'})
 const saved=saveScene(db,'raid',fixture(),'Old title')
 assert.equal(saved.enabled,true);assert.equal(saved.priority,9);assert.equal(saved.volume,32);assert.equal(saved.template,'New {user}');assert.deepEqual(saved.scene,fixture())
 }finally{db.close()}
})

test('scene scheduler sleeps through static layers and wakes at precise boundaries',()=>{
 const base=fixture(),layer={...base.layers[0]!,enter:'none' as const,exit:'none' as const,start:1000,end:4000}
 const scene={...base,layers:[layer]}
 assert.equal(nextSceneFrame(scene,0),1000)
 assert.equal(nextSceneFrame(scene,1000),3000)
 assert.equal(nextSceneFrame(scene,4000),1000)
 const animated={...scene,layers:[{...layer,enter:'fade' as const,enterMs:300,exit:'fade' as const,exitMs:300}]}
 assert.equal(nextSceneFrame(animated,1000),16)
 assert.equal(nextSceneFrame(animated,1300),2400)
 assert.equal(nextSceneFrame(animated,3700),16)
 const particles={...scene,layers:[{...layer,kind:'particles' as const}]}
 assert.equal(nextSceneFrame(particles,1200),16)
 assert.equal(typeof new Function('return ('+nextSceneFrame.toString()+')')(),'function')
})
test('rules cache invalidates after update and does not retain rolled back profile data',()=>{
 const db=openDatabase(':memory:')
 try{const a=rules(db);assert.equal(a,rules(db));db.exec('BEGIN IMMEDIATE');saveRule(db,{...defaultRule('raid'),volume:27});assert.equal(rules(db).find(x=>x.key==='raid')?.volume,27);db.exec('ROLLBACK');assert.equal(rules(db).find(x=>x.key==='raid')?.volume,100)}
 finally{db.close()}
})

import {sampleLayer,scaleMedia,fitMediaSize,retimeLayer} from '../src/shared/scene.ts'
import {testEvent,renderText} from '../src/shared/alerts.ts'
test('keyframes interpolate, move with timeline, retain image ratio, and validate crop',()=>{const l={...fixture().layers[0]!,crop:{top:10,right:5,bottom:0,left:0},keyframes:[{...sampleLayer(fixture().layers[0]!,0),time:0,easing:'linear' as const},{...sampleLayer(fixture().layers[0]!,0),x:90,time:1000,easing:'linear' as const}]};assert.equal(sampleLayer(l,500).x,70);assert.deepEqual(parseScene({...fixture(),layers:[l]}).layers[0],l);assert.equal(retimeLayer(l,500,5000,500).keyframes?.[0]?.time,500);assert.throws(()=>parseScene({...fixture(),layers:[{...l,crop:{top:0,bottom:0,left:60,right:60}}]}));const m=fitMediaSize(800,600,1920,1080),r=scaleMedia(m.width,m.height,10,2,true);assert.ok(Math.abs(r.width/r.height-m.width/m.height)<1e-9);const raid=defaultRule('raid');assert.match(renderText(raid.template,testEvent(raid,'test')),/25/);assert.equal(sceneForRule(raid).layers[0]?.backgroundOpacity,0)})

test('default legacy layout gets modern title; custom saved scenes stay intact; explicit title style preserves identity and timeline',()=>{const raid=defaultRule('raid'),l=sceneForRule({...raid,layout:normalizeLayout({})}).layers[0]!;assert.equal(l.backgroundOpacity,0);assert.equal(l.fontWeight,700);const old={...fixture().layers[0]!,backgroundOpacity:90,background:'#843935',start:500};const scene={...fixture(),layers:[old]};assert.deepEqual(sceneForRule({...raid,scene}),scene);const styled=titleStyle(old,true);assert.equal(styled.id,old.id);assert.equal(styled.start,500);assert.equal(styled.backgroundOpacity,0);assert.equal(styled.accentColor,'#e3c048');assert.equal(parseScene({...scene,layers:[styled]}).layers[0]?.fontWeight,700)})

import {stampKeyframe,resizeCorner,resizeEdge} from '../src/shared/scene.ts'
test('first keyframe at 2s preserves initial geometry and interpolates; corners anchor opposite or center',()=>{const l={...makeLayer('image','k',5000),width:10,height:10};const k=stampKeyframe(l,2000,{width:20,height:20});assert.equal(k.keyframes?.length,2);assert.equal(sampleLayer(k,0).width,10);assert.equal(sampleLayer(k,1000).width,15);assert.equal(sampleLayer(k,2000).width,20);const g=sampleLayer(l,0),r=resizeCorner(g,100,50,1000,500,1,1,true,false);assert.equal(r.width,20);assert.equal(r.height,20);assert.equal(r.x-r.width/2,g.x-g.width/2);assert.equal(r.y-r.height/2,g.y-g.height/2);const c=resizeCorner(g,50,25,1000,500,-1,-1,true,true);assert.equal(c.x,g.x);assert.equal(c.y,g.y)})

test('edge drag resizes only its axis and anchors opposite edge; Ctrl keeps center',()=>{const g={x:50,y:50,width:20,height:20,rotation:0,opacity:100};const r=resizeEdge(g,100,30,1000,500,'right',false);assert.equal(r.width,30);assert.equal(r.height,20);assert.equal(r.x-r.width/2,40);assert.equal(r.y,50);const l=resizeEdge(g,-100,0,1000,500,'left',false);assert.equal(l.x+l.width/2,60);const top=resizeEdge(g,25,-50,1000,500,'top',false);assert.equal(top.height,30);assert.equal(top.width,20);assert.equal(top.y+top.height/2,60);const c=resizeEdge(g,100,0,1000,500,'right',true);assert.equal(c.width,40);assert.equal(c.x,50)})

test('scene player does not rewrite static geometry every animation frame and invalidates on edit',()=>{
 const savedDocument=Object.getOwnPropertyDescriptor(globalThis,'document'),savedResize=Object.getOwnPropertyDescriptor(globalThis,'ResizeObserver')
 let writes=0
 class ElementStub{
  children:ElementStub[]=[];clientWidth=1920;clientHeight=1080
  style=new Proxy({} as Record<string,string>,{set(obj,key,value){if(['left','top','width','height','clipPath'].includes(String(key)))writes++;Reflect.set(obj,key,value);return true}})
  append(...nodes:ElementStub[]){this.children.push(...nodes)}
  replaceChildren(){this.children=[]}
 }
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>new ElementStub()}})
 Object.defineProperty(globalThis,'ResizeObserver',{configurable:true,value:class{observe(){} disconnect(){}}})
 try{
  const scene=fixture(),root=new ElementStub()
  const player=createScenePlayer(root as unknown as HTMLElement,scene,'test','',100,()=>{},sampleLayer)
  player.paint(1);const afterFirst=writes
  for(let t=2;t<250;t++)player.paint(t)
  assert.equal(writes,afterFirst)
  const moved={...scene,layers:[{...scene.layers[0]!,x:70,crop:{top:5,right:0,bottom:0,left:0}}]}
  player.updateGeometry(moved);player.paint(260)
  const node=root.children[0]!.children[0]!
  assert.equal(node.style.left,'70%');assert.equal(node.style.clipPath,'inset(5% 0% 0% 0%)')
  const afterEdit=writes;player.paint(270);assert.equal(writes,afterEdit)
  player.dispose()
 }finally{
  if(savedDocument)Object.defineProperty(globalThis,'document',savedDocument);else Reflect.deleteProperty(globalThis,'document')
  if(savedResize)Object.defineProperty(globalThis,'ResizeObserver',savedResize);else Reflect.deleteProperty(globalThis,'ResizeObserver')
 }
})

import {assignRuleMedia,ruleMedia} from '../src/shared/scene-legacy.ts'
test('library assignment works with simple rules and existing scenes without losing other layers',()=>{
 const audio='a'.repeat(64)+'.wav',image='b'.repeat(64)+'.png',plain=assignRuleMedia(defaultRule('raid'),'audio',audio)
 assert.equal(ruleMedia(plain,'audio'),audio);assert.equal(sceneForRule(plain).layers.find(l=>l.kind==='audio')?.asset,audio)
 const base={...defaultRule('raid'),scene:fixture()},withAudio=assignRuleMedia(base,'audio',audio),withImage=assignRuleMedia(withAudio,'image',image)
 assert.equal(ruleMedia(withImage,'audio'),audio);assert.equal(ruleMedia(withImage,'image'),image)
 assert.equal(withImage.scene?.duration,base.scene.duration);assert.deepEqual(parseScene(withImage.scene),withImage.scene)
 const removed=assignRuleMedia(withImage,'audio','');assert.equal(ruleMedia(removed,'audio'),'');assert.equal(ruleMedia(removed,'image'),image)
 const locked={...withImage,scene:{...withImage.scene!,layers:withImage.scene!.layers.map(l=>l.kind==='audio'?{...l,locked:true}:l)}}
 assert.throws(()=>assignRuleMedia(locked,'audio',audio));assert.throws(()=>assignRuleMedia(plain,'audio',image))
})


test('GIF layers restart on replay and activation without reloading static images or every frame',()=>{
 const savedDocument=Object.getOwnPropertyDescriptor(globalThis,'document'),savedResize=Object.getOwnPropertyDescriptor(globalThis,'ResizeObserver')
 class ElementStub{
  children:ElementStub[]=[];clientWidth=1920;clientHeight=1080;style:Record<string,string>={};sources:string[]=[]
  set src(value:string){this.sources.push(value)}
  append(...nodes:ElementStub[]){this.children.push(...nodes)}
  replaceChildren(){this.children=[]}
  addEventListener(name:string,fn:()=>void){if(name==='load')fn()}
 }
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>new ElementStub()}})
 Object.defineProperty(globalThis,'ResizeObserver',{configurable:true,value:class{observe(){} disconnect(){}}})
 try{
  const gif='a'.repeat(64)+'.gif',png='b'.repeat(64)+'.png',root=new ElementStub(),base='media/'
  const scene={...fixture(),layers:[{...makeLayer('image','gif',5000),asset:gif,start:1000,end:4000},{...makeLayer('image','second',5000),asset:gif},{...makeLayer('image','png',5000),asset:png}]}
  const player=createScenePlayer(root as unknown as HTMLElement,scene,'test',base,100,()=>{},sampleLayer)
  const [a,b,c]=root.children[0]!.children.map(l=>l.children[0]!)
  assert.deepEqual(a!.sources,[base+gif]);player.paint(0,false,true);player.paint(0,true)
  assert.equal(a!.sources.length,1);assert.equal(b!.sources.length,2)
  player.paint(1000,true);const first=a!.sources.at(-1)!;assert.ok(first.startsWith(base+gif+'?gifReplay='));assert.notEqual(first,b!.sources.at(-1))
  player.paint(1050,true);player.paint(2000,true);assert.equal(a!.sources.length,2)
  player.paint(5000,false);player.paint(0,false);player.paint(0,true);player.paint(1000,true)
  assert.equal(a!.sources.length,3);assert.notEqual(a!.sources.at(-1),first)
  player.paint(2000,true);player.paint(1200,true);assert.equal(a!.sources.length,4)
  assert.deepEqual(c!.sources,[base+png]);player.dispose()
 }finally{
  if(savedDocument)Object.defineProperty(globalThis,'document',savedDocument);else Reflect.deleteProperty(globalThis,'document')
  if(savedResize)Object.defineProperty(globalThis,'ResizeObserver',savedResize);else Reflect.deleteProperty(globalThis,'ResizeObserver')
 }
})

test('multiple accent variables round-trip, deduplicate and reject invalid keys',()=>{
 const s=fixture(),layer={...s.layers[0]!,accentVariables:['user','viewers'],accentColor:'#e3c048'}
 const scene={...s,layers:[layer]}
 assert.deepEqual(parseScene(JSON.parse(JSON.stringify(scene))),scene)
 assert.deepEqual(parseScene({...s,layers:[{...layer,accentVariables:['user','user','bits']}]}).layers[0]?.accentVariables,['user','bits'])
 assert.throws(()=>parseScene({...s,layers:[{...layer,accentVariables:['unknown']}]}))
 assert.throws(()=>parseScene({...s,layers:[{...layer,accentVariables:'user'}]}))
 const db=openDatabase(':memory:')
 try{saveScene(db,'raid',scene,'Raid');assert.deepEqual(rules(db).find(r=>r.key==='raid')?.scene,scene)}finally{db.close()}
})
test('serialized scene player highlights multiple and repeated variables, and preserves legacy behavior',()=>{
 const oldDoc=Object.getOwnPropertyDescriptor(globalThis,'document'),oldResize=Object.getOwnPropertyDescriptor(globalThis,'ResizeObserver')
 class ElementStub{
  children:ElementStub[]=[];style:Record<string,string>={};clientWidth=1920;clientHeight=1080;textContent=''
  append(...nodes:ElementStub[]){this.children.push(...nodes)}
  replaceChildren(){this.children=[]}
 }
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>new ElementStub(),createTextNode:(text:string)=>Object.assign(new ElementStub(),{textContent:text})}})
 Object.defineProperty(globalThis,'ResizeObserver',{configurable:true,value:class{observe(){} disconnect(){}}})
 try{
  const playerFactory=new Function('return ('+createScenePlayer.toString()+')')() as typeof createScenePlayer
  const render=(options:Partial<Scene['layers'][number]>)=>{
   const root=new ElementStub(),scene={...fixture(),layers:[{...fixture().layers[0]!,text:'{user} / {viewers} / {bits} / {user}',accentColor:'#e3c048',...options}]}
   const player=playerFactory(root as unknown as HTMLElement,scene,'alert','',100,()=>{},sampleLayer,{user:'Viewer',viewers:'25',bits:'25'})
   const layer=root.children[0]!.children[0]!,tokens=layer.children[0]?.children.filter(n=>n.style.color==='#e3c048').map(n=>n.textContent)??[]
   player.dispose();return tokens
  }
  assert.deepEqual(render({accentVariables:['user','viewers']}),['Viewer','25','Viewer'])
  assert.deepEqual(render({accentVariable:'bits'}),['25'])
  assert.deepEqual(render({accentVariables:[],accentVariable:'user',accentAfter:' / '}),[])
  assert.deepEqual(render({accentAfter:'Viewer / '}),['25 / 25 / Viewer'])
 }finally{
  if(oldDoc)Object.defineProperty(globalThis,'document',oldDoc);else Reflect.deleteProperty(globalThis,'document')
  if(oldResize)Object.defineProperty(globalThis,'ResizeObserver',oldResize);else Reflect.deleteProperty(globalThis,'ResizeObserver')
 }
})
