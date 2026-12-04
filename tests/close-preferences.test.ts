import {test} from 'node:test'
import assert from 'node:assert/strict'
import {openDatabase} from '../src/main/database/index.ts'
import {closeBehavior,saveCloseBehavior,automaticClose} from '../src/main/runtime/close-preferences.ts'
test('close behavior is persisted, validated, and safe if the tray is unavailable',()=>{const db=openDatabase(':memory:');try{assert.equal(closeBehavior(db),'ask');assert.equal(saveCloseBehavior(db,'minimize'),'minimize');assert.equal(closeBehavior(db),'minimize');assert.equal(automaticClose(closeBehavior(db),true),'minimize');assert.equal(automaticClose(closeBehavior(db),false),null);assert.throws(()=>saveCloseBehavior(db,'back'));assert.equal(saveCloseBehavior(db,'quit'),'quit');assert.equal(automaticClose(closeBehavior(db),false),'quit');saveCloseBehavior(db,'ask');assert.equal(automaticClose(closeBehavior(db),true),null)}finally{db.close()}})
