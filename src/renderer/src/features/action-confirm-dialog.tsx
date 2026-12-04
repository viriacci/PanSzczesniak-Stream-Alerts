import {useEffect,useRef,useState} from 'react'
import type {ConfirmRequest} from '../../../shared/contracts'
import {Button} from '../components/ui'
import {Icon} from '../components/icons'
export function ActionConfirmDialog({request,onClose}:{request:ConfirmRequest;onClose:()=>void}){
 const ref=useRef<HTMLDialogElement>(null),pending=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{const d=ref.current,previous=document.activeElement;d?.showModal();return()=>{if(d?.open)d.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus()}},[])
 const choose=async(index:number)=>{if(pending.current)return;pending.current=true;setBusy(true);setError('');try{await window.pssa.confirmChoice(request.id,index);onClose()}catch{setError('Nie udało się potwierdzić operacji.');pending.current=false;setBusy(false)}}
 const order=[request.cancelId,...request.buttons.map((_,i)=>i).filter(i=>i!==request.cancelId)]
 return <dialog ref={ref} className="pssa-compact-dialog pssa-action-confirm" aria-labelledby="action-confirm-title" onCancel={e=>{e.preventDefault();void choose(request.cancelId)}}><div className="action-confirm-content"><div className="action-confirm-heading"><span className={'action-confirm-symbol'+(request.warning?' warning':'')}><Icon name="shield" size={24}/></span><div><small>PSSA / {request.warning?'OSTRZEŻENIE':'POTWIERDZENIE'}</small><h2 id="action-confirm-title">{request.title}</h2></div></div><strong>{request.message}</strong>{request.detail&&<p className="action-confirm-detail">{request.detail}</p>}{error&&<p role="alert">{error}</p>}</div><footer className="close-dialog-footer action-confirm-actions">{order.map(index=><Button key={index} data-response={index} autoFocus={index===request.cancelId} disabled={busy} variant={index===request.cancelId?'secondary':'primary'} onClick={()=>void choose(index)}>{request.buttons[index]}</Button>)}</footer></dialog>
}
