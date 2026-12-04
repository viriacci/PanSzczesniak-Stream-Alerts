export type PreviewView={zoom:number;x:number;y:number}
export type PreviewBounds={width:number;height:number;canvasWidth:number;canvasHeight:number}
export const fitPreview:PreviewView={zoom:1,x:0,y:0}
const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n))
export function constrainPreview(view:PreviewView,bounds:PreviewBounds):PreviewView{
 const zoom=clamp(view.zoom,.25,4)
 const x=Math.max(0,(bounds.canvasWidth*zoom-bounds.width)/2),y=Math.max(0,(bounds.canvasHeight*zoom-bounds.height)/2)
 return {zoom,x:clamp(view.x,-x,x),y:clamp(view.y,-y,y)}
}
export function zoomPreview(view:PreviewView,bounds:PreviewBounds,delta:number,anchorX:number,anchorY:number):PreviewView{
 if(!Number.isFinite(delta)||!delta)return view
 const zoom=clamp(Math.round(view.zoom*Math.exp(-clamp(delta,-600,600)*.0015)*100)/100,.25,4),ratio=zoom/view.zoom
 return constrainPreview({zoom,x:anchorX+(view.x-anchorX)*ratio,y:anchorY+(view.y-anchorY)*ratio},bounds)
}
export function panPreview(view:PreviewView,bounds:PreviewBounds,dx:number,dy:number):PreviewView{
 return constrainPreview({...view,x:view.x-dx,y:view.y-dy},bounds)
}
