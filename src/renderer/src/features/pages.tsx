import {NavigationSettings} from './navigation'
import type {Navigation} from '../../../shared/layout'
import {ThemeLogo} from '../components/ThemeLogo'
import {themes,themeIds} from '../../../shared/themes'
import {memo} from 'react'
import {RuntimeSettings,DiagnosticsPage} from './runtime'
import type {RuntimePreferences,UpdateInfo} from '../../../shared/runtime'
import {AnalyticsPage} from './analytics'
import {LibraryPage,ProfilesPage} from './library'
import {StudioPage} from './studio'
import {LiveCenter} from './live'
import type {LiveState} from '../../../shared/live'
import {ObsPage} from './obs'
import type {ObsState,AgentState} from '../../../shared/obs'
import { QueuePage } from './queue'
import { AlertsPage, TwitchPage, MigrationPanel, AdvancedTwitchLogin } from './alerts'
import type { AlertState } from '../../../shared/alerts'
import type { SystemStatus,CloseBehavior } from '../../../shared/contracts'
import type { LayoutPreferences } from '../../../shared/layout'
import type { NavItem } from '../navigation'
import { Button, Empty, Panel, Status, SettingsSection } from '../components/ui'
import { Icon, type IconName } from '../components/icons'
const MemoAnalytics=memo(AnalyticsPage),MemoLibrary=memo(LibraryPage),MemoStudio=memo(StudioPage),MemoQueue=memo(QueuePage),MemoDiagnostics=memo(DiagnosticsPage)
type Props={closeBehavior:CloseBehavior;onCloseBehavior:(v:CloseBehavior)=>Promise<void>;update?:UpdateInfo;checkUpdate:()=>Promise<UpdateInfo>;openUpdate:()=>void;runtime?:RuntimePreferences;saveRuntime:(p:RuntimePreferences)=>Promise<RuntimePreferences>;live?:LiveState;obs?:ObsState;agent?:AgentState;alertState?:AlertState;item:NavItem;status?:SystemStatus;layout:LayoutPreferences;busy:boolean;onCompact:()=>void;onReset:()=>void;onLayout:(v:Partial<LayoutPreferences>)=>void;onNavigation:(v:Navigation)=>void;editingMenu:boolean;onEditMenu:()=>void;onIntegrations:()=>void}
export function PageContent({closeBehavior,onCloseBehavior,update,checkUpdate,openUpdate,runtime,saveRuntime,live,obs,agent,alertState,item,status,layout,busy,onCompact,onReset,onLayout,onNavigation,editingMenu,onEditMenu,onIntegrations}:Props) {
 if(item.id==='dashboard')return <><LiveCenter state={live} obs={obs} pending={alertState?.queue.pendingCount??null} onIntegrations={onIntegrations}/><Panel title="Ostatnia aktywność">{alertState?.queue.history.length?alertState.queue.history.slice(0,4).map(x=><div className="setting-row" key={x.id}><span>{x.text}</span><small className="muted">{x.status}</small></div>):<Empty title="Brak zarejestrowanych zdarzeń">Ostatnie zakończone alerty pojawią się tutaj.</Empty>}</Panel></>
 if(item.id==='analytics')return <MemoAnalytics/>
 if(item.id==='library')return <MemoLibrary base={alertState?.twitch.overlayUrl??''} lowPower={runtime?.mode==='streaming'}/>
 if(item.id==='profiles')return <ProfilesPage alerts={alertState} live={live}/>
 if(item.id==='studio')return <MemoStudio state={alertState}/>
 if(item.id==='settings')return <>
  <NavigationSettings navigation={layout.navigation} onChange={onNavigation} editing={editingMenu} onEdit={onEditMenu}/>
  <SettingsSection title="Wygląd i układ">
   <div className="setting-row"><div><h3>Zamykanie okna</h3><p>Zachowanie przy kliknięciu X. Minimalizacja pozostawia alerty aktywne.</p></div><select className="close-behavior-select" aria-label="Zamykanie okna" value={closeBehavior} disabled={busy} onChange={e=>void onCloseBehavior(e.target.value as CloseBehavior)}><option value="ask">Zawsze pytaj</option><option value="minimize">Minimalizuj do zasobnika</option><option value="quit">Zamknij PSSA</option></select></div>
   <div className="setting-row"><div><h3>Tryb kompaktowy</h3><p>Mniejsza ilość wolnej przestrzeni między elementami.</p></div><Button role="switch" aria-checked={status?.compact??false} disabled={!status||busy} onClick={onCompact}>{status?.compact?'Włączony':'Wyłączony'}</Button></div>
   <div className="setting-row"><div><h3>Inspektor</h3><p>Prawy panel kontekstowy.</p></div><Button role="switch" aria-checked={layout.inspectorOpen} disabled={busy} onClick={()=>onLayout({inspectorOpen:!layout.inspectorOpen})}>{layout.inspectorOpen?'Włączony':'Wyłączony'}</Button></div>
   <div className="setting-row"><div><h3>Rozmiar paneli</h3><p>Menu: {layout.sidebarWidth}px · Inspektor: {layout.inspectorWidth}px</p></div><Button disabled={busy} onClick={onReset}>Przywróć układ</Button></div>
  </SettingsSection>
  {runtime&&<RuntimeSettings runtime={runtime} save={saveRuntime} update={update} checkUpdate={checkUpdate} openUpdate={openUpdate}/>}
  {runtime&&<SettingsSection title="Skórki aplikacji"><div className="theme-grid">{themeIds.map(id=>{const t=themes[id];return <button type="button" className="theme-choice" key={id} aria-pressed={runtime.theme===id} disabled={busy} onClick={()=>void saveRuntime({...runtime,theme:id}).catch(()=>window.alert('Nie udało się zapisać skórki.'))}><div className="theme-preview" data-preview={id} style={{background:t.colors[0],color:id==='vivionyx'?'#f2efed':t.colors[2],borderColor:id==='vivionyx'?t.colors[1]:t.colors[2]}}><ThemeLogo theme={id} className="theme-mark"/><strong>{t.name}</strong><div className="theme-swatches">{t.colors.map(c=><i key={c} style={{background:c}}/>)}</div></div><strong>{runtime.theme===id?'Aktywna':'Wybierz'}</strong></button>})}</div></SettingsSection>}
  <SettingsSection title="Logowanie zaawansowane"><AdvancedTwitchLogin state={alertState}/></SettingsSection>
 </>
 if(item.id==='diagnostics')return <MemoDiagnostics/>
 if(item.id==='documentation')return <><Panel title="Skróty klawiaturowe"><dl className="details"><dt>Ctrl + B</dt><dd>Zwiń / rozwiń menu</dd><dt>Ctrl + I</dt><dd>Inspektor</dd><dt>Ctrl + ,</dt><dd>Ustawienia</dd><dt>Strzałki / Home / End</dt><dd>Zmiana szerokości aktywnego separatora</dd><dt>Esc</dt><dd>Zamknij okno dialogowe</dd></dl></Panel><Panel title="Przewodnik po projekcie"><p>Dokumentacja techniczna i materiały do nauki znajdują się w katalogu docs repozytorium PSSA.</p></Panel></>
 if(item.id==='queue'||item.id==='activity')return <MemoQueue state={alertState?.queue}/>
 if(item.id==='integrations')return <><TwitchPage state={alertState}/><ObsPage obs={obs} agent={agent}/><MigrationPanel/></>
 if(item.id==='alerts'||item.id==='rewards')return <AlertsPage key={item.id+':'+(alertState?.profileId??'default')} state={alertState} rewards={item.id==='rewards'}/>
 return <Panel title={item.label} action={<Status>Etap {item.stage}</Status>}><Empty title="Moduł w przygotowaniu">{item.description} Funkcjonalność nie jest jeszcze dostępna.</Empty></Panel>
}
