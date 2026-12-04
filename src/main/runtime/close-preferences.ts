import type {DatabaseSync} from 'node:sqlite'
import type {CloseBehavior} from '../../shared/contracts.ts'
const key='window.closeBehavior.v1'
export function closeBehavior(db:DatabaseSync):CloseBehavior{
 const value=db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value
 return value==='minimize'||value==='quit'?value:'ask'
}
export function saveCloseBehavior(db:DatabaseSync,value:unknown):CloseBehavior{
 if(value!=='ask'&&value!=='minimize'&&value!=='quit')throw Error('Invalid close behavior')
 db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
 return value
}
export function automaticClose(value:CloseBehavior,canMinimize:boolean):'minimize'|'quit'|null{
 return value==='quit'?'quit':value==='minimize'&&canMinimize?'minimize':null
}
