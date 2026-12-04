import {useEffect,useRef,useState} from 'react'
import type {CloseChoice,CloseBehavior} from '../../../shared/contracts'
import type {ThemeId} from '../../../shared/themes'
import {ThemeLogo} from '../components/ThemeLogo'
import {Icon} from '../components/icons'
import {Button} from '../components/ui'

export function CloseDialog({theme,canMinimize,onClose}:{theme:ThemeId;canMinimize:boolean;onClose:(behavior:CloseBehavior)=>void}){
 const ref=useRef<HTMLDialogElement>(null),pending=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[remember,setRemember]=useState(false)
 useEffect(()=>{const d=ref.current,previous=document.activeElement;d?.showModal();return()=>{if(d?.open)d.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus()}},[])
 const choose=async(choice:CloseChoice)=>{if(pending.current)return;pending.current=true;setBusy(true);setError('');try{const behavior=await window.pssa.closeChoice(choice,remember&&choice!=='back');onClose(behavior)}catch{setError('Nie udało się wykonać tej operacji.');pending.current=false;setBusy(false)}}
 return <dialog ref={ref} className="pssa-compact-dialog pssa-close-dialog" aria-labelledby="close-title" onCancel={e=>{e.preventDefault();void choose('back')}}>
  <div className="close-dialog-content"><div className="close-dialog-brand"><ThemeLogo theme={theme} className="close-dialog-logo"/><span>PSSA <small>STREAM ALERTS</small></span></div><h2 id="close-title">Co chcesz zrobić?</h2>
   <div className="close-dialog-options">
    <button type="button" className="close-option close-option-accent" disabled={busy||!canMinimize} onClick={()=>void choose('minimize')}><span className="close-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4M9 10h6"/></svg></span><span className="close-option-copy"><strong>Minimalizuj</strong><small>{canMinimize?'Schowaj do zasobnika. Alerty pozostaną aktywne.':'Zasobnik systemowy jest niedostępny.'}</small></span><Icon name="chevron"/></button>
    <button type="button" className="close-option" disabled={busy} onClick={()=>void choose('quit')}><span className="close-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M12 3v9M6.3 6.5a8 8 0 1 0 11.4 0"/></svg></span><span className="close-option-copy"><strong>Zamknij PSSA</strong><small>Zakończ program i działanie alertów.</small></span><Icon name="chevron"/></button>
   </div>{error&&<p role="alert">{error}</p>}
  </div><footer className="close-dialog-footer close-remember-footer"><label className="alert-checkbox"><input type="checkbox" checked={remember} disabled={busy} onChange={e=>setRemember(e.target.checked)}/> Zapamiętaj</label><Button autoFocus disabled={busy} onClick={()=>void choose('back')}>Wróć</Button></footer>
 </dialog>
}
