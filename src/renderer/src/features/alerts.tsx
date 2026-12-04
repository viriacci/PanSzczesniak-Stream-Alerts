import {assignRuleMedia,ruleMedia} from '../../../shared/scene-legacy'
import type {Asset} from '../../../shared/library'
import {ImageLibraryPicker} from './visual-pickers'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {defaultRule,alertVariableHints,type AlertRule,type AlertState} from '../../../shared/alerts'
import {Button,Panel,Status} from '../components/ui'
import {Icon,type IconName} from '../components/icons'
import type {Reward} from '../../../shared/alerts'
const labels:Record<string,string>={raid:'Raid',follow:'Follow',sub:'Subskrypcja',prime_sub:'Prime',resub:'Odnowienie',gift:'Gift sub',mass_gift:'Mass gift',bits:'Bits'}
export function useAlerts(slow=false){
 const [state,setState]=useState<AlertState>()
 useEffect(()=>{let active=true;let running=false;let revision=-1
  const poll=async()=>{if(running||document.hidden)return;running=true;try{const v=await window.pssa.alertPoll(revision);if(active){revision=v.revision;if(v.state)setState(v.state)}}catch{revision=-1;if(active)setState(undefined)}finally{running=false}}
  void poll();const t=window.setInterval(poll,slow?5000:1500);return()=>{active=false;window.clearInterval(t)}
 },[slow])
 return state
}
export function TwitchPage({state}:{state?:AlertState}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const t=state?.twitch
 async function run(action:()=>Promise<unknown>,success:string){setBusy(true);setMessage('');try{await action();if(success)setMessage(success)}catch{setMessage('Operacja nie powiodła się. Sprawdź status i konfigurację.')}finally{setBusy(false)}}
 return <>
  <Panel title="Twitch" action={<Status tone={t?.phase==='connected'?'ready':t?.phase==='error'?'warning':'neutral'}>{t?.phase??'Inicjalizacja'}</Status>}>
   <p>{t?.login?'Kanał: '+t.login:'Zaloguj się na Twitch, aby odbierać zdarzenia i nagrody kanału.'}</p><p>{t?.detail}</p><p className="muted">{t?.lastAlert?<>Ostatnie odebrane zdarzenie: {t.lastAlert.kind} · {new Date(t.lastAlert.at).toLocaleString("pl-PL")} · {t.lastAlert.outcome==="queued"?"Dodano do kolejki":t.lastAlert.outcome==="filtered"?"Odfiltrowano lub powtórzenie (sprawdź historię kolejki)":"Błąd reguły alertu"}</>:"Nie odebrano jeszcze zdarzenia alertu Twitch w tej sesji."}</p>
   <div className="alert-actions"><Button variant="primary" disabled={busy||!t?.publicLogin||t.phase==='authorizing'} onClick={()=>void run(()=>window.pssa.twitchDeviceLogin(),'Autoryzacja zakończona.')}>Zaloguj się przez Twitch</Button><Button disabled={busy||!t?.login} onClick={()=>void run(()=>window.pssa.twitchConnect(),'Rozpoczęto ponowne połączenie.')}>Połącz ponownie</Button><Button disabled={!t?.login&&t?.phase!=='authorizing'} onClick={()=>void window.pssa.twitchLogout().catch(()=>setMessage('Nie udało się anulować.'))}>Wyloguj / anuluj</Button></div>
   {t?.deviceCode&&<p>Kod autoryzacji: <strong>{t.deviceCode}</strong>. Zatwierdź go w przeglądarce.</p>}
   {t&&!t.publicLogin&&<p className="muted">Logowanie uproszczone oczekuje na rejestrację aplikacji PSSA. Logowanie własną aplikacją jest dostępne w ustawieniach.</p>}

  </Panel>
  <Panel title="Nakładka OBS" detail="Dodaj jako źródło przeglądarkowe 1920x1080"><label className="alert-form">Adres lokalny<input readOnly value={t?.overlayUrl??''} onFocus={e=>e.target.select()}/></label></Panel>
  {message&&<p role="status">{message}</p>}
 </>
}
export function AdvancedTwitchLogin({state}:{state?:AlertState}){
 const [id,setId]=useState(''),[secret,setSecret]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const t=state?.twitch
 function login(e:FormEvent){e.preventDefault();const value=secret;setSecret('');setBusy(true);setMessage('');void window.pssa.twitchLogin(id.trim(),value).then(()=>setMessage('Autoryzacja zakończona.')).catch(()=>setMessage('Logowanie nie powiodło się.')).finally(()=>setBusy(false))}
 return <><p>Opcjonalne logowanie przy użyciu własnej aplikacji Twitch Developer Console.</p><form className="alert-form" onSubmit={login}><label>Client ID<input required autoComplete="off" value={id} onChange={e=>setId(e.target.value)}/></label><label>Client Secret<input type="password" required autoComplete="off" value={secret} onChange={e=>setSecret(e.target.value)}/></label><div className="alert-actions"><Button type="submit" variant="primary" disabled={busy||t?.phase==='authorizing'}>Połącz z Twitch</Button></div></form><Button disabled={t?.phase!=='authorizing'} onClick={()=>void window.pssa.twitchLogout().catch(()=>setMessage('Nie udało się anulować.'))}>Anuluj logowanie</Button>{message&&<p role="status">{message}</p>}</>
}
export function MigrationPanel(){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 return <Panel title="Migracja PSSA 1.x"><p>Import konfiguracji starej wersji. Istniejące przypisania o tych samych kluczach zostaną zastąpione. Tokeny nie są importowane.</p><Button disabled={busy} onClick={()=>{setBusy(true);void window.pssa.importLegacy().then(r=>setMessage(r?'Import: '+r.count+' reguł. '+r.warnings.join('; '):'Anulowano.')).catch(()=>setMessage('Nie udało się zaimportować konfiguracji.')).finally(()=>setBusy(false))}}>Importuj konfigurację</Button>{message&&<p role="status">{message}</p>}</Panel>
}
function RuleEditor({initial,onClose,profile,base}:{initial:AlertRule;onClose:()=>void;profile:string;base:string}){
 const [rule,setRule]=useState(initial),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [assets,setAssets]=useState<Asset[]>([]),[libraryError,setLibraryError]=useState(false)
 async function refreshAssets(){try{setAssets((await window.pssa.libraryState()).assets);setLibraryError(false)}catch{setLibraryError(true)}}
 useEffect(()=>{void refreshAssets()},[])
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const d=dialog.current;const previous=document.activeElement;d?.showModal();return()=>{if(d?.open)d.close();if(previous instanceof HTMLElement)previous.focus()}},[])
 const patch=(p:Partial<AlertRule>)=>setRule(v=>({...v,...p}))
 async function run(action:()=>Promise<void>){setBusy(true);setMessage('');try{await action()}catch{setMessage('Nie udało się wykonać operacji. Sprawdź pliki i ustawienia.')}finally{setBusy(false)}}
 return <dialog ref={dialog} className="rule-dialog" aria-labelledby="rule-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}><header className="rule-dialog-header"><h2 id="rule-dialog-title">{labels[rule.key]??rule.title}</h2><Button disabled={busy} onClick={onClose} aria-label="Zamknij edycję"><Icon name="close"/></Button></header><form className="alert-form rule-dialog-form" onSubmit={e=>{e.preventDefault();void run(async()=>{await window.pssa.saveAlert(rule,profile);setMessage('Zapisano.')})}}>
  <div className="rule-dialog-body"><label className="alert-checkbox"><input type="checkbox" checked={rule.enabled} onChange={e=>patch({enabled:e.target.checked})}/> Włącz alert</label>{!rule.enabled&&<p role="status" className="muted">Alert jest wyłączony. Test działa niezależnie od tego ustawienia. Włącz alert i zapisz, aby reagował na prawdziwe zdarzenia Twitch.</p>}
  <p className="muted">Prawdziwe zdarzenia odrzucone przez ustawienia alertu znajdziesz w historii kolejki.</p><label>Treść alertu<input maxLength={500} value={rule.template} onChange={e=>patch({template:e.target.value})}/></label><p className="muted" data-variable-hints>Zmienne: {alertVariableHints(rule.key).map(v=>'{'+v.key+'} ('+v.label+')').join(', ')}</p>
  {rule.scene?<p className="muted">Czas i pozostałe warstwy sceny edytuj w Kreatorze Alertów.</p>:<label>Czas wyświetlania (s)<input type="number" min={1} max={120} step={0.5} value={rule.duration} onChange={e=>patch({duration:Number(e.target.value)})}/></label>}
  <div className="queue-fields">{([{key:'priority',label:'Priorytet',max:10},{key:'cooldown',label:'Cooldown (s)',max:3600},{key:'volume',label:'Głośność (%)',max:100},{key:'minCount',label:'Minimalna liczba (Bits/widzowie/prezenty/miesiące)',max:1000000}] as const).map(field=><label key={field.key}>{field.label}<input type="number" min={0} max={field.max} step={1} value={rule[field.key]} onChange={e=>patch({[field.key]:Number(e.target.value)})}/></label>)}</div>
  {(['image','audio'] as const).map(kind=>{const id=ruleMedia(rule,kind),choices=assets.filter(a=>a.kind===kind&&!a.missing),blocked=!!rule.scene&&!rule.scene.layers.some(l=>l.kind===kind&&!l.locked)&&(rule.scene.layers.some(l=>l.kind===kind)||rule.scene.layers.length>=32);return <div className="alert-form" key={kind}><h3>{kind==='image'?'Grafika / GIF':'Dźwięk'}</h3>{kind==='image'?<ImageLibraryPicker assets={assets} base={base} value={id} disabled={busy||blocked} onChange={asset=>{try{setRule(v=>assignRuleMedia(v,kind,asset))}catch{setMessage('Nie można zmienić tej warstwy.')}}}/>:<label>Biblioteka – dźwięk<select aria-label={'Biblioteka '+kind} value={id} disabled={busy||blocked} onChange={e=>{try{setRule(assignRuleMedia(rule,kind,e.target.value))}catch{setMessage('Nie można zmienić tej warstwy.')}}}><option value="">Brak</option>{id&&!choices.some(a=>a.id===id)&&<option value={id}>{assets.find(a=>a.id===id)?.name??'Bieżący plik'}</option>}{choices.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}<div className="alert-actions"><Button disabled={busy||blocked} onClick={()=>void run(async()=>{const file=await window.pssa.chooseMedia(kind);if(file){setRule(assignRuleMedia(rule,kind,file));await refreshAssets()}})}>Wybierz z dysku</Button><Button disabled={busy||blocked||!id} onClick={()=>setRule(assignRuleMedia(rule,kind,''))}>Usuń</Button></div>{blocked&&<p className="muted">Warstwa zablokowana lub limit warstw.</p>}</div>})}
  <Button disabled={busy} onClick={()=>void refreshAssets()}>Odśwież bibliotekę</Button>{libraryError&&<p role="status">Nie udało się odczytać biblioteki. Spróbuj odświeżyć.</p>}
  </div><footer className="rule-dialog-footer"><div className="alert-actions"><Button type="submit" variant="primary" disabled={busy}>Zapisz</Button>{!rule.enabled&&<Button disabled={busy} onClick={()=>void run(async()=>{const enabled={...rule,enabled:true};await window.pssa.saveAlert(enabled,profile);setRule(enabled);setMessage('Zapisano. Alert jest włączony.')})}>Zapisz i włącz</Button>}<Button disabled={busy} onClick={()=>void run(async()=>{await window.pssa.saveAlert(rule,profile);const n=await window.pssa.testAlert(rule.key);setMessage(n?'Test dodany do kolejki.':'Kolejka jest pełna.')})}>Zapisz i testuj</Button></div>
  {message&&<p role="status">{message}</p>}</footer>
 </form></dialog>
}
const tileIcons:Record<string,IconName>={raid:'users',follow:'bell',sub:'shield',prime_sub:'bolt',resub:'clock',gift:'gift',mass_gift:'layers',bits:'bolt'}
function RewardArt({reward,icon}:{reward?:Reward;icon:IconName}){
 const [failed,setFailed]=useState(false)
 useEffect(()=>setFailed(false),[reward?.image])
 return <span className="rule-tile-art" style={reward?.color?{backgroundColor:reward.color}:undefined}>{reward?.image&&!failed?<img src={reward.image} referrerPolicy="no-referrer" alt="" onError={()=>setFailed(true)} loading="lazy"/>:<Icon name={icon} size={30}/>}</span>
}
export function AlertsPage({state,rewards=false}:{state?:AlertState;rewards?:boolean}){
 const [selected,setSelected]=useState<{rule:AlertRule;profile:string}>(),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const rules=state?.rules??[]
 const rewardMap=new Map((state?.rewards??[]).map(r=>['reward:'+r.id,r]))
 const list=rewards?[...rules.filter(r=>r.key.startsWith('reward:')),...(state?.rewards??[]).filter(x=>!rules.some(r=>r.key==='reward:'+x.id)).map(x=>defaultRule('reward:'+x.id,x.title))]:rules.filter(r=>!r.key.startsWith('reward:'))

 async function sync(){setBusy(true);try{await window.pssa.syncRewards();setMessage('Nagrody pobrane.')}catch{setMessage('Nie udało się pobrać nagród. Sprawdź autoryzację i dostęp do punktów kanału.')}finally{setBusy(false)}}
 return <>{rewards&&<Panel tourId="rewards-sync" title="Nagrody kanału" action={<Button disabled={busy||!state?.twitch.login} onClick={()=>void sync()}>Synchronizuj</Button>}><p>{message||'Pobierz aktualne nagrody lub zaimportuj konfigurację PSSA 1.x.'}</p></Panel>}<Panel tourId={rewards?'rewards-list':'alerts-list'} title={rewards?'Przypisania nagród':'Typy alertów'}>{!list.length&&<p>Brak reguł do wyświetlenia.</p>}<div className="rule-grid" data-page={rewards?'rewards':'alerts'}>{list.map(rule=>{const reward=rewardMap.get(rule.key);return <button data-tour={rewards?'rewards-tile':'alerts-tile'} className="rule-tile" key={rule.key} type="button" onClick={()=>setSelected({rule,profile:state?.profileId??'default'})}><RewardArt reward={reward} icon={rewards?'gift':tileIcons[rule.key]??'bell'}/><strong>{reward?.title??labels[rule.key]??rule.title}</strong>{reward&&<small>{reward.cost.toLocaleString('pl-PL')} pkt</small>}<Status tone={rule.enabled?'ready':'neutral'}>{rule.enabled?'Włączony':'Wyłączony'}</Status></button>})}</div></Panel>{selected&&<RuleEditor key={selected.rule.key} initial={selected.rule} profile={selected.profile} base={state?.twitch.overlayUrl??''} onClose={()=>setSelected(undefined)}/>}</>
}
