import {randomUUID} from 'node:crypto'
import type {BrowserWindow} from 'electron'
import {IPC,type ConfirmRequest} from '../../shared/contracts'
type Options={title:string;message:string;detail?:string;buttons:string[];cancelId:number;defaultId?:number;type?:'question'|'warning'}
type Pending={request:ConfirmRequest;resolve:(value:{response:number})=>void}
const states=new WeakMap<BrowserWindow,{ready:boolean;pending?:Pending}>()
export function registerConfirmations(window:BrowserWindow){
 const state:{ready:boolean;pending?:Pending}={ready:false};states.set(window,state)
 const reset=()=>{state.ready=false;const p=state.pending;state.pending=undefined;if(p)p.resolve({response:p.request.cancelId})}
 window.webContents.on('did-start-loading',reset);window.webContents.on('render-process-gone',reset);window.once('closed',reset)
 return {ready:()=>{state.ready=true},choose:(id:unknown,response:unknown)=>{
  const p=state.pending
  if(!p||id!==p.request.id||typeof response!=='number'||!Number.isInteger(response)||response<0||response>=p.request.buttons.length)throw Error('Invalid confirmation response')
  state.pending=undefined;p.resolve({response})
 },dispose:()=>{reset();states.delete(window);if(!window.isDestroyed()){window.webContents.removeListener('did-start-loading',reset);window.webContents.removeListener('render-process-gone',reset);window.removeListener('closed',reset)}}}
}
export async function confirmInApp(window:BrowserWindow,options:Options):Promise<{response:number}>{
 const state=states.get(window)
 if(!state?.ready||window.isDestroyed()||window.webContents.isCrashed())throw Error('Interfejs potwierdzenia jest niedostępny. Otwórz PSSA ponownie.')
 if(state.pending)throw Error('Inne potwierdzenie jest już otwarte.')
 const request:ConfirmRequest={id:randomUUID(),title:options.title,message:options.message,detail:options.detail??'',buttons:options.buttons,cancelId:options.cancelId,warning:options.type==='warning'}
 return new Promise((resolve,reject)=>{state.pending={request,resolve};try{window.webContents.send(IPC.confirmRequest,request)}catch(e){state.pending=undefined;reject(e)}})
}
