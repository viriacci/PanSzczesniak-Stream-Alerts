import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventSub} from '../src/main/twitch/eventsub.ts'
import type {AlertEvent} from '../src/shared/alerts.ts'
class Socket extends EventTarget {
 closed=false
 close(){this.closed=true;this.dispatchEvent(new Event('close'))}
 message(type:string,payload:any,extra:Record<string,unknown>={}){
  this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({metadata:{message_type:type,...extra},payload})}))
 }
}
const settle=()=>new Promise<void>(r=>setImmediate(r))
test('EventSub reconnect keeps old socket until welcome, avoids resubscription and duplicates',async()=>{
 const sockets:Socket[]=[],events:AlertEvent[]=[],states:string[]=[]
 let calls=0
 const client=new EventSub({identity:{userId:'42',login:'test'},helix:async()=>{calls++;return {}}},phase=>states.push(phase),e=>events.push(e),()=>{const s=new Socket();sockets.push(s);return s as unknown as WebSocket})
 try{
  client.start();const old=sockets[0]!
  old.message('session_welcome',{session:{id:'old',keepalive_timeout_seconds:10}});await settle();assert.equal(calls,8)
  const event={event:{user_name:'viewer'}}
  const meta={message_id:'one',subscription_type:'channel.follow'}
  old.message('notification',event,meta)
  old.message('session_reconnect',{session:{reconnect_url:'wss://eventsub.wss.twitch.tv/ws?reconnect=1'}})
  assert.equal(old.closed,false);const next=sockets[1]!
  next.message('session_welcome',{session:{id:'next',keepalive_timeout_seconds:10}});await settle()
  assert.equal(old.closed,true);assert.equal(calls,8)
  next.message('notification',event,meta);next.message('notification',event,{...meta,message_id:'two'})
  assert.equal(events.length,2);assert.equal(states.at(-1),'connected')
  next.message('session_reconnect',{session:{reconnect_url:'wss://example.org/ws'}})
  assert.equal(sockets.length,2)
  client.stop();next.message('notification',event,{...meta,message_id:'three'});assert.equal(events.length,2)
 }finally{client.stop()}
})

test('socket creation failure schedules retry and migration failure retains old connection',async()=>{
 const states:string[]=[],sockets:Socket[]=[];let fail=true
 const client=new EventSub({identity:{userId:'42',login:'test'},helix:async()=>({})},phase=>states.push(phase),()=>{},()=>{if(fail)throw Error('socket unavailable');const s=new Socket();sockets.push(s);return s as unknown as WebSocket})
 try{
  client.start();assert.equal(states.at(-1),'retrying')
  client.stop();fail=false;client.start()
  const old=sockets[0]!;old.message('session_welcome',{session:{id:'one',keepalive_timeout_seconds:10}});await settle()
  fail=true;old.message('session_reconnect',{session:{reconnect_url:'wss://eventsub.wss.twitch.tv/ws?reconnect=1'}})
  await settle();assert.equal(old.closed,false);assert.equal(states.at(-1),'connected')
 }finally{client.stop()}
})

test('failed replacement socket does not terminate a still-valid EventSub connection',async()=>{
 const sockets:Socket[]=[],events:AlertEvent[]=[],states:string[]=[]
 const client=new EventSub({identity:{userId:'42',login:'test'},helix:async()=>({})},p=>states.push(p),e=>events.push(e),()=>{const socket=new Socket();sockets.push(socket);return socket as unknown as WebSocket})
 try{client.start();const old=sockets[0]!;old.message('session_welcome',{session:{id:'old',keepalive_timeout_seconds:10}});await settle()
  old.message('session_reconnect',{session:{reconnect_url:'wss://eventsub.wss.twitch.tv/ws?reconnect=1'}});sockets[1]!.close()
  assert.equal(old.closed,false);assert.equal(states.at(-1),'connected')
  old.message('notification',{event:{user_name:'viewer'}},{message_id:'one',subscription_type:'channel.follow'});assert.equal(events.length,1)
 }finally{client.stop()}
})

import {openDatabase} from '../src/main/database/index.ts'
import {AlertQueue,type Transport} from '../src/main/alerts/queue.ts'
import {defaultRule} from '../src/shared/alerts.ts'
test('real EventSub notification enters paused queue and only approved item plays',async()=>{
 const db=openDatabase(':memory:'),sockets:Socket[]=[],details:string[]=[];let playing=''
 const transport:Transport={online:()=>true,send:p=>{playing=p.attempt;return true},active:id=>id===playing,cancel:()=>{playing=''},volume:()=>{}}
 const queue=new AlertQueue(db,transport)
 const client=new EventSub({identity:{userId:'42',login:'test'},helix:async(_path,body:any)=>{if(body.type==='channel.cheer')throw Error('403');return {}}},(_phase,detail)=>details.push(detail),e=>queue.enqueue(e,{...defaultRule(e.kind),enabled:true}),()=>{const s=new Socket();sockets.push(s);return s as unknown as WebSocket})
 try{
  queue.command({type:'pause',paused:true});client.start()
  const s=sockets[0]!;s.message('session_welcome',{session:{id:'session',keepalive_timeout_seconds:10}});await settle()
  assert.match(details.at(-1)!,/channel.cheer/)
  s.message('notification',{event:{user_name:'Viewer'}},{message_id:'actual-follow',subscription_type:'channel.follow'});await settle()
  assert.equal(queue.state().pendingCount,1);assert.equal(queue.state().pending[0]?.source,'twitch')
  const id=queue.state().pending[0]!.id;queue.command({type:'approve',id});assert.equal(queue.state().current?.id,id)
  assert.throws(()=>queue.command({type:'skip-pending',id}));assert.equal(queue.acknowledge(playing),true)
  assert.equal(queue.state().settings.paused,true)
 }finally{client.stop();queue.stop();db.close()}
})
