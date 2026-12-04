import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,truncate} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {copyMedia,lastMediaDirectory,rememberMediaDirectory} from '../src/main/alerts/media.ts'
import {openDatabase} from '../src/main/database/index.ts'
test('content-addressed media repairs corrupted copy and leaves no temporary file',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pssa-media-'))
 try{
  const src=join(root,'source.gif'),target=join(root,'media')
  await writeFile(src,'GIF89a')
  const name=await copyMedia(src,target,'image')
  await writeFile(join(target,name),'broken')
  assert.equal(await copyMedia(src,target,'image'),name)
  assert.equal(await readFile(join(target,name),'utf8'),'GIF89a')
  assert.deepEqual(await readdir(target),[name])
 }finally{await rm(root,{recursive:true,force:true})}
})

test('streaming import rejects empty and oversized files without publishing partial content',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pssa-media-limits-'))
 try{
  const src=join(root,'source.gif'),target=join(root,'media')
  await writeFile(src,'GIF89a');const name=await copyMedia(src,target,'image')
  await truncate(src,0);await assert.rejects(()=>copyMedia(src,target,'image'),/pusty/i)
  await truncate(src,50*1024*1024+1);await assert.rejects(()=>copyMedia(src,target,'image'),/50 MB/)
  assert.deepEqual(await readdir(target),[name]);assert.equal(await readFile(join(target,name),'utf8'),'GIF89a')
 }finally{await rm(root,{recursive:true,force:true})}
})


test('media chooser remembers the latest successful folder across database reopen and falls back if missing',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pssa-media-dialog-')),a=join(root,'images'),b=join(root,'audio'),dbPath=join(root,'settings.sqlite')
 let db:ReturnType<typeof openDatabase>|undefined
 try{
  await mkdir(a);await mkdir(b);db=openDatabase(dbPath)
  assert.equal(await lastMediaDirectory(db),undefined)
  rememberMediaDirectory(db,join(a,'alert.gif'));assert.equal(await lastMediaDirectory(db),a)
  rememberMediaDirectory(db,'relative.mp3');assert.equal(await lastMediaDirectory(db),a)
  rememberMediaDirectory(db,join(b,'sound.mp3'));db.close();db=undefined
  db=openDatabase(dbPath);assert.equal(await lastMediaDirectory(db),b)
  await rm(b,{recursive:true});assert.equal(await lastMediaDirectory(db),undefined)
  rememberMediaDirectory(db,join(a,'video.mp4'));assert.equal(await lastMediaDirectory(db),a)
 }finally{db?.close();await rm(root,{recursive:true,force:true})}
})
