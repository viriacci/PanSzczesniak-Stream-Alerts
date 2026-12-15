import {parseScene} from '../../shared/scene.ts'
import type { DatabaseSync } from 'node:sqlite'
import { defaultRule, kinds, parseRule, validKey, type AlertRule } from '../../shared/alerts.ts'
type RuleSnapshot={raw:unknown;rules:AlertRule[];changes:unknown;version:unknown}
const cache=new WeakMap<DatabaseSync,RuleSnapshot>()
const readers=new WeakMap<DatabaseSync,ReturnType<typeof prepareReaders>>()
function prepareReaders(db:DatabaseSync){
 return {
  // total_changes is per connection; data_version detects commits on other connections.
  revision:db.prepare('SELECT total_changes() AS changes, data_version AS version FROM pragma_data_version'),
  value:db.prepare("SELECT value FROM settings WHERE key='alerts.v1'")
 }
}
// Cached rules are immutable. Use saveRule/saveRules to edit.
export function rules(db:DatabaseSync):AlertRule[]{
 let reader=readers.get(db)
 if(!reader){reader=prepareReaders(db);readers.set(db,reader)}
 // Never publish uncommitted rules to the cache: SQLite can roll them back
 // without incrementing total_changes again.
 const revision=db.isTransaction===false?reader.revision.get():undefined
 const previous=cache.get(db)
 if(revision&&previous&&previous.changes===revision.changes&&previous.version===revision.version)return previous.rules
 const raw=reader.value.get()?.value
 if(previous&&previous.raw===raw){
  if(revision)cache.set(db,{...previous,changes:revision.changes,version:revision.version})
  return previous.rules
 }
 const map=new Map(kinds.filter(k=>k!=='redemption').map(k=>[k as string,defaultRule(k)]))
 if(typeof raw==='string'){
  let list:unknown;try{list=JSON.parse(raw)}catch{throw Error('Uszkodzona konfiguracja alertów')}
  if(!Array.isArray(list))throw Error('Uszkodzona konfiguracja alertów')
  for(const item of list){const rule=parseRule(item);map.set(rule.key,rule)}
 }
 const result=[...map.values()]
 if(revision)cache.set(db,{raw,rules:result,changes:revision.changes,version:revision.version})
 return result
}
export function saveRules(db:DatabaseSync,list:AlertRule[]){
 if(list.length>1024)throw Error('Too many rules')
 const safe=list.map(parseRule)
 db.prepare("INSERT INTO settings(key,value) VALUES ('alerts.v1',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(safe));cache.delete(db)
}
export function saveRule(db:DatabaseSync,value:unknown){
 const rule=parseRule(value),map=new Map(rules(db).map(x=>[x.key,x]));map.set(rule.key,rule);saveRules(db,[...map.values()]);return rule
}

export function saveScene(db:DatabaseSync,key:unknown,value:unknown,title:unknown){
 if(typeof key!=='string'||!validKey(key)||typeof title!=='string'||title.length>200)throw Error('Invalid scene key')
 const scene=parseScene(value),current=rules(db).find(r=>r.key===key)??defaultRule(key,title)
 return saveRule(db,{...current,scene,duration:scene.duration/1000})
}
