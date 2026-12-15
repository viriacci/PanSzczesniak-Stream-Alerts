import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import type {DatabaseSync} from 'node:sqlite'
import {openDatabase} from '../src/main/database/index.ts'
import {defaultRule} from '../src/shared/alerts.ts'
import {rules,saveRules} from '../src/main/alerts/store.ts'

const rule=(title:string)=>({...defaultRule('follow'),title})
const title=(db:DatabaseSync)=>rules(db).find(r=>r.key==='follow')?.title
const rawWrite=(db:DatabaseSync,value:string)=>db.prepare("INSERT INTO settings (key,value) VALUES ('alerts.v1',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value)

test('alert rule cache reuses unchanged snapshots and sees same-connection writes',()=>{
 const db=openDatabase(':memory:')
 try{
  saveRules(db,[rule('AAA')])
  const original=rules(db)
  assert.strictEqual(rules(db),original)
  db.prepare("INSERT INTO settings VALUES ('unrelated','x')").run()
  assert.strictEqual(rules(db),original)
  rawWrite(db,JSON.stringify([rule('BBB')])) // Same length, different contents.
  assert.equal(title(db),'BBB')
  assert.notStrictEqual(rules(db),original)
  db.prepare("DELETE FROM settings WHERE key='alerts.v1'").run()
  assert.equal(title(db),defaultRule('follow').title)
 }finally{db.close()}
})

test('alert rule cache sees changes committed by another connection',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pssa-rules-cache-')),db=openDatabase(join(dir,'pssa.sqlite')),other=openDatabase(join(dir,'pssa.sqlite'))
 try{
  saveRules(db,[rule('Old')])
  assert.equal(title(db),'Old')
  saveRules(other,[rule('New')])
  assert.equal(title(db),'New')
 }finally{other.close();db.close();rmSync(dir,{recursive:true,force:true})}
})

test('alert rule cache never serves rolled-back values and sees committed edits',()=>{
 const db=openDatabase(':memory:')
 try{
  saveRules(db,[rule('Stable')]);assert.equal(title(db),'Stable')
  db.exec('BEGIN');rawWrite(db,JSON.stringify([rule('Temporary')]));assert.equal(title(db),'Temporary')
  db.exec('ROLLBACK');assert.equal(title(db),'Stable')
  db.exec('BEGIN');saveRules(db,[rule('Committed')]);assert.equal(title(db),'Committed')
  db.exec('COMMIT');assert.equal(title(db),'Committed')
 }finally{if(db.isTransaction)db.exec('ROLLBACK');db.close()}
})
