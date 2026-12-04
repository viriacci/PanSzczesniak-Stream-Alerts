import test from 'node:test'
import assert from 'node:assert/strict'
import {fitPreview,zoomPreview,panPreview,constrainPreview} from '../src/shared/preview-zoom.ts'
const bounds={width:400,height:300,canvasWidth:400,canvasHeight:225}
test('preview zoom is bounded and keeps cursor anchor when space allows',()=>{
 const next=zoomPreview(fitPreview,bounds,-120,100,0)
 assert.ok(next.zoom>1);assert.ok(Math.abs((100-next.x)/next.zoom-100)<.01)
 assert.equal(zoomPreview({zoom:4,x:0,y:0},bounds,-600,0,0).zoom,4)
 assert.equal(zoomPreview({zoom:.25,x:0,y:0},bounds,600,0,0).zoom,.25)
})
test('panning cannot lose the canvas and fitting recenters it',()=>{
 assert.deepEqual(panPreview({zoom:2,x:0,y:0},bounds,999,-999),{zoom:2,x:-200,y:75})
 assert.deepEqual(constrainPreview({zoom:1,x:200,y:200},bounds),fitPreview)
})
