import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyTemplateScene,sceneForRule} from '../src/shared/scene-legacy.ts'
import {defaultRule} from '../src/shared/alerts.ts'
test('template keeps destination message and source visual style',()=>{const follow=defaultRule('follow'),raid=defaultRule('raid'),source=sceneForRule(follow),target=sceneForRule(raid);source.layers[0]!.text='{user} zaczyna obserwować!';source.layers[0]!.fontSize=88;target.layers[0]!.text='{user} najeżdża z {viewers} widzami!';const result=applyTemplateScene(source,target,raid);assert.equal(result.layers[0]!.text,target.layers[0]!.text);assert.equal(result.layers[0]!.fontSize,88);assert.equal(source.layers[0]!.text,'{user} zaczyna obserwować!')})

test('template result omits obsolete optional title accents and round-trips through JSON',()=>{const raid=defaultRule('raid'),source=sceneForRule(defaultRule('follow'));source.layers[0]!.accentAfter=' obserwuje ';source.layers[0]!.accentVariable='user';const result=applyTemplateScene(source,sceneForRule(raid),raid);assert.equal(Object.hasOwn(result.layers[0]!,'accentAfter'),false);assert.equal(Object.hasOwn(result.layers[0]!,'accentVariable'),false);assert.deepEqual(JSON.parse(JSON.stringify(result)),result)})

test('all template layers are normalized, including undefined optional fields on secondary layers',()=>{const raid=defaultRule('raid'),source=sceneForRule(defaultRule('follow'));source.layers.push({...source.layers[0]!,id:'secondary',text:'Logo',accentColor:undefined,accentAfter:undefined,shadow:undefined});const result=applyTemplateScene(source,sceneForRule(raid),raid);assert.equal(result.layers[1]!.text,'Logo');assert.deepEqual(JSON.parse(JSON.stringify(result)),result);assert.equal(Object.hasOwn(result.layers[1]!,'accentColor'),false);assert.equal(source.layers.length,2)})
test('destination reward text and semantic accent are retained',()=>{const reward=defaultRule('reward:example'),source=sceneForRule(defaultRule('follow')),target=sceneForRule(reward);target.layers[0]!.text='{user} odbiera {reward}';target.layers[0]!.accentVariable='reward';source.layers[0]!.accentColor='#abcdef';const result=applyTemplateScene(source,target,reward);assert.equal(result.layers[0]!.text,target.layers[0]!.text);assert.equal(result.layers[0]!.accentVariable,'reward');assert.equal(result.layers[0]!.accentColor,'#abcdef');assert.deepEqual(JSON.parse(JSON.stringify(result)),result)})

test('templates retain multiple destination accents and explicit no-accent state',()=>{
 const rule=defaultRule('raid'),source=sceneForRule(defaultRule('follow')),target=sceneForRule(rule)
 source.layers[0]!.accentVariables=['reward'];source.layers[0]!.accentColor='#abcdef'
 target.layers[0]!.text='{user} / {viewers}';target.layers[0]!.accentVariables=['user','viewers']
 const result=applyTemplateScene(source,target,rule)
 assert.deepEqual(result.layers[0]!.accentVariables,['user','viewers'])
 assert.equal(result.layers[0]!.accentColor,'#abcdef')
 assert.equal(result.layers[0]!.text,target.layers[0]!.text)
 target.layers[0]!.accentVariables=[]
 assert.deepEqual(applyTemplateScene(source,target,rule).layers[0]!.accentVariables,[])
 assert.equal(Object.hasOwn(applyTemplateScene(source,sceneForRule(rule),rule).layers[0]!,'accentVariables'),false)
})
