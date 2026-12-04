import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyTemplateScene,sceneForRule} from '../src/shared/scene-legacy.ts'
import {defaultRule} from '../src/shared/alerts.ts'
test('template keeps destination message and source visual style',()=>{const follow=defaultRule('follow'),raid=defaultRule('raid'),source=sceneForRule(follow),target=sceneForRule(raid);source.layers[0]!.text='{user} zaczyna obserwować!';source.layers[0]!.fontSize=88;target.layers[0]!.text='{user} najeżdża z {viewers} widzami!';const result=applyTemplateScene(source,target,raid);assert.equal(result.layers[0]!.text,target.layers[0]!.text);assert.equal(result.layers[0]!.fontSize,88);assert.equal(source.layers[0]!.text,'{user} zaczyna obserwować!')})
