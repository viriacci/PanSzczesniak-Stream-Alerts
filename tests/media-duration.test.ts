import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gifDurationMs,fitLayerDuration} from '../src/shared/media-duration.ts'
import {makeLayer,type Scene} from '../src/shared/scene.ts'
import {assignRuleMedia} from '../src/shared/scene-legacy.ts'
import {defaultRule} from '../src/shared/alerts.ts'
test('GIF duration reads frame delays and skips data blocks',()=>{const header=[...Buffer.from('GIF89a'),1,0,1,0,0,0,0],frame=(n:number)=>[0x21,0xf9,4,0,n,0,0,0,0x2c,0,0,0,0,1,0,1,0,0,2,2,0x44,1,0];assert.equal(gifDurationMs(Uint8Array.from([...header,...frame(20),...frame(30),0x3b])),500);assert.equal(gifDurationMs(Uint8Array.from([...header,...frame(20)])),null);assert.equal(gifDurationMs(Uint8Array.from([...header,...frame(20),0x3b])),null)})
test('media extends scene and late layers, never shortens it, respects 120s limit',()=>{const l={...makeLayer('audio','a',5000),start:2000,end:4000},scene:Scene={version:1,width:1920,height:1080,duration:5000,layers:[l,makeLayer('text','t',5000)]};const next=fitLayerDuration(scene,'a',8000);assert.equal(next.duration,10000);assert.equal(next.layers[0]!.end,10000);assert.equal(next.layers[1]!.end,10000);assert.equal(fitLayerDuration(next,'a',1000).duration,10000);assert.equal(fitLayerDuration(scene,'a',200000).duration,120000);assert.equal(assignRuleMedia(defaultRule('raid'),'audio','a'.repeat(64)+'.wav',8280).duration,8.28)})
