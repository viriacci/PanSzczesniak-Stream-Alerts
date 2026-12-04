import {copyMedia} from './alerts/media'
import {rememberAsset} from './library/store'
import {testTone} from './alerts/test-tone'
import {createConnection,createServer as createTcpServer} from 'node:net'
import {DockControl,type DockDescriptor} from './obs/dock-control'
import {CrashLog} from './runtime/crashes'
import {launchNodeAgent} from './agent/launch'
import {BRAND} from '../shared/brand'
import {RuntimeService} from './runtime/service'
import {pendingRestore} from './runtime/backup'
import {preferences,savePreferences} from './runtime/preferences'
import type {RuntimePreferences} from '../shared/runtime'
import { createHash } from 'node:crypto'
import { makeLayer,sampleLayer,type Scene } from '../shared/scene'
import { AgentBridge } from './agent/bridge'
import { ObsService } from './obs/service'
import { AlertsService } from './alerts/service'
import { app, BrowserWindow, dialog, session, screen, Tray, Menu, nativeImage, crashReporter } from 'electron'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { readWindowState, writeWindowState } from './window-state'
import {SCHEMA_VERSION,  openDatabase } from './database'
import { registerIpc } from './ipc'
import {IPC,type CloseChoice} from '../shared/contracts'
import {closeBehavior,saveCloseBehavior,automaticClose} from './runtime/close-preferences'
import {confirmInApp} from './runtime/confirmation'
import { createLogger } from './logger'

const agentMode=process.argv.includes('--pssa-agent')
const smoke = process.argv.includes('--smoke-test')
const directory = smoke
  ? mkdtempSync(join(tmpdir(), 'pssa-smoke-'))
  : join(app.getPath('appData'), 'PSSA 2 Dev')
mkdirSync(directory, { recursive: true })
if(agentMode)mkdirSync(join(directory,'agent-runtime'),{recursive:true})
app.setPath('userData', agentMode?join(directory,'agent-runtime'):directory)
app.setName('PSSA 2 Dev')
const log = createLogger(directory)
const crashes=new CrashLog(directory,app.getVersion(),'main')
let window: BrowserWindow | undefined
let db: DatabaseSync | undefined
let disposeIpc: (() => void) | undefined
let cleaned = false
let backgrounded=false
let runtime:RuntimeService|undefined
let tray:Tray|undefined
let reveal:()=>void=()=>{}
let alerts:AlertsService|undefined
let obs:ObsService|undefined
let agent:AgentBridge|undefined
let dockControl:DockControl|undefined

function cleanup(failed=false): void {
  if (cleaned) return
  cleaned = true
  try{dockControl?.stop()}catch{console.warn('PSSA: dock cleanup failed')}
  try{disposeIpc?.()}catch{console.warn('PSSA: IPC cleanup failed')}
  try{runtime?.stop(failed);tray?.destroy()}catch{console.warn('PSSA: runtime cleanup failed')}
  try{agent?.stop()}catch{console.warn('PSSA: agent bridge cleanup failed')}
  try{obs?.stop()}catch{console.warn('PSSA: OBS cleanup failed')}
  try{alerts?.stop()}catch{console.warn('PSSA: service cleanup failed')}
  try{db?.close()}catch{console.warn('PSSA: database cleanup failed')}
  log('shutdown')
}
function fail(error?:unknown): void {
  if(smoke){console.error('PSSA SMOKE FAILURE:',error instanceof Error?error.stack:String(error));try{writeFileSync(join(process.cwd(),'pssa-smoke-failure.txt'),error instanceof Error?error.stack??error.message:String(error))}catch{}}
  crashes.write('startup-failed','',null,error instanceof Error?error.stack:undefined)
  log('startup-failed')
  if (!smoke) dialog.showErrorBox(BRAND, 'Nie udało się uruchomić aplikacji. Sprawdź application.log w katalogu danych.')
  cleanup(true)
  app.exit(1)
}

async function start(): Promise<void> {
  log('startup')
  db = openDatabase(join(directory, 'pssa.sqlite'))
  const restoreStatus=smoke?'':pendingRestore(db,directory)
  const file = join(__dirname, '../renderer/index.html')
  const devUrl = !app.isPackaged && !smoke ? process.env.ELECTRON_RENDERER_URL : undefined
  if (devUrl) {
    const url = new URL(devUrl)
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.username || url.password) {
      throw new Error('Development renderer must be loopback HTTP')
    }
  }
  const document = devUrl ? new URL(devUrl).href : pathToFileURL(file).href
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const activeDb=db
  alerts=new AlertsService(activeDb,directory,()=>window,app.getPath('documents'))
  // Exercise real Chromium playback with an occupied default overlay port in smoke runs.
  const occupied=smoke?createTcpServer(socket=>socket.destroy()):undefined
  if(occupied)await new Promise<void>((resolve,reject)=>{occupied.once('error',reject);occupied.listen(18766,'127.0.0.1',resolve)})
  try{await alerts.start(!smoke)}finally{occupied?.close()}
  const activeAlerts=alerts
  const activeObs=new ObsService(activeDb,state=>{try{activeAlerts.observeObs(state)}catch{console.warn('PSSA: telemetry write failed')}})
  obs=activeObs
  if(!smoke)activeObs.start()
  if(!smoke){agent=new AgentBridge(directory,async()=>activeAlerts.reloadOverlay());agent.start()}
  let modeGeneration=0,loading:Promise<void>|undefined
  function rememberWindow(w:BrowserWindow){
   if(cleaned||smoke||w.isDestroyed())return
   try{writeWindowState(activeDb,{bounds:w.getNormalBounds(),maximized:w.isMaximized()})}catch{console.warn('PSSA: unable to persist window bounds')}
  }
  function createWindow(){
   const state=readWindowState(activeDb,screen.getAllDisplays().map(d=>d.workArea))
   const w=new BrowserWindow({
    title:BRAND+' 2',...state.bounds,minWidth:700,minHeight:440,
    titleBarStyle:'hidden',titleBarOverlay:{color:'#111114',symbolColor:'#e8e7eb',height:36},
    show:false,backgroundColor:'#101012',
    webPreferences:{autoplayPolicy:'no-user-gesture-required',preload:join(__dirname,'../preload/index.js'),contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,webviewTag:false,devTools:!app.isPackaged}
   })
   window=w
   w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
   w.webContents.on('will-navigate',event=>event.preventDefault())
   w.webContents.on('will-attach-webview',event=>event.preventDefault())
   w.webContents.on('render-process-gone',(_e,details)=>{if(details.reason==='clean-exit')return;log('renderer-gone');if(smoke)fail();else if(!cleaned&&window===w)dialog.showErrorBox(BRAND,'Interfejs uległ awarii. Uruchom aplikację ponownie.')})
   let closeReady=false,closePending=false
   const canMinimize=()=>!!tray||smoke
   const chooseClose=(choice:CloseChoice,remember=false)=>{
    if(!closePending||cleaned||window!==w||w.isDestroyed())throw Error('No active close request')
    if(choice==='minimize'&&!canMinimize())throw Error('Zasobnik systemowy jest niedostępny.')
    const behavior=remember&&choice!=='back'?saveCloseBehavior(activeDb,choice):closeBehavior(activeDb)
    closePending=false
    if(choice==='minimize'){backgrounded=true;modeGeneration++;w.hide()}
    if(choice==='quit')setImmediate(()=>{if(!cleaned)app.quit()})
    return behavior
   }
   w.webContents.on('did-start-loading',()=>{closeReady=false;closePending=false})
   w.on('close',event=>{
    rememberWindow(w)
    if(cleaned)return
    event.preventDefault()
    if(closePending)return
    closePending=true
    const automatic=automaticClose(closeBehavior(activeDb),canMinimize())
    if(automatic){chooseClose(automatic);return}
    if(closeReady&&!w.webContents.isCrashed()){w.webContents.send(IPC.closeRequest,canMinimize());return}
    // Fallback when the renderer has not initialized or has crashed.
    const hide=canMinimize()
    void dialog.showMessageBox(w,{type:'question',title:'PSSA',message:'Co chcesz zrobić?',buttons:hide?['Minimalizuj','Zamknij PSSA','Wróć']:['Zamknij PSSA','Wróć'],defaultId:hide?0:1,cancelId:hide?2:1}).then(({response})=>{
     if(!cleaned&&window===w&&!w.isDestroyed()&&closePending)chooseClose(hide?(response===0?'minimize':response===1?'quit':'back'):(response===0?'quit':'back'))
    }).catch(()=>{closePending=false})
   })
   w.once('closed',()=>{if(window===w){window=undefined;disposeIpc?.();disposeIpc=undefined}})
   if(state.maximized&&!smoke)w.maximize()
   disposeIpc=registerIpc(w,activeDb,document,app.getVersion(),activeAlerts,activeObs,agent,runtime!,{ready:()=>{closeReady=true},choose:chooseClose})
   return w
  }
  const showWindow=async(show=true)=>{
   if(cleaned)return
   backgrounded=false
   let w=window
   if(!w||w.isDestroyed()){
    w=createWindow()
    const pending=devUrl?w.loadURL(document):w.loadFile(file)
    loading=pending
    try{await pending}catch(e){if(window===w&&!w.isDestroyed())w.destroy();throw e}finally{if(loading===pending)loading=undefined}
   }else if(loading)await loading
   if(cleaned||backgrounded||window!==w||w.isDestroyed())return
   if(show){if(w.isMinimized())w.restore();w.show();w.focus()}
  }
  const hibernate=()=>{
   backgrounded=true
   const w=window
   if(!w||w.isDestroyed())return
   rememberWindow(w)
   disposeIpc?.();disposeIpc=undefined;window=undefined
   w.destroy()
  }
  reveal=()=>{modeGeneration++;if(preferences(activeDb).mode==='background')savePreferences(activeDb,{...preferences(activeDb),mode:'streaming'});void showWindow().catch(()=>{if(!cleaned)dialog.showErrorBox(BRAND,'Nie udało się przywrócić interfejsu. Uruchom PSSA ponownie.')})}
  const applyMode=(p:RuntimePreferences)=>{
   if(smoke||cleaned)return
   const g=++modeGeneration
   if(p.mode!=='background'||!tray){if(p.mode==='background'&&!tray)savePreferences(activeDb,{...p,mode:'streaming'});if(backgrounded)reveal();return}
   // Deliver the IPC response before destroying the renderer and its document.
   setTimeout(()=>{if(g===modeGeneration&&!cleaned)hibernate()},150)
  }
  function trayImage(){const source=nativeImage.createFromPath(app.isPackaged?join(process.resourcesPath,'branding','pssa-card.png'):join(app.getAppPath(),'src','renderer','src','assets','pssa-card.png'));return source.isEmpty()?source:source.resize({height:24,quality:'best'})}
  if(smoke&&trayImage().isEmpty())throw Error('Tray logo missing from application')
  if(!smoke){
   try{
    const icon=trayImage()
    if(icon.isEmpty())throw Error('PSSA tray logo missing')
    tray=new Tray(icon);tray.setToolTip(BRAND)
    tray.setContextMenu(Menu.buildFromTemplate([{label:'Otwórz PSSA',click:()=>reveal()},{label:'Zakończ PSSA',click:()=>app.quit()}]))
    tray.on('double-click',()=>reveal())
   }catch{tray=undefined}
  }
  runtime=new RuntimeService(activeDb,directory,()=>window,activeAlerts,activeObs,agent,restoreStatus,applyMode,smoke?async()=>({state:'available',version:'2.0.0-rc.999',url:'https://github.com/viriacci/PanSzczesniak-Stream-Alerts/releases/tag/v2.0.0-rc.999',notes:'Test aktualizacji',asset:{name:'PSSA-Setup-2.0.0-rc.999-x64.exe',url:'https://github.com/viriacci/PanSzczesniak-Stream-Alerts/releases/download/v2.0.0-rc.999/PSSA-Setup-2.0.0-rc.999-x64.exe',sha256:'a'.repeat(64),size:2048},detail:'Dostępna aktualizacja PSSA.'}):undefined,smoke?async()=>{throw Error('Test pobierania: kontrolowany błąd instalatora.')} :undefined)
  if(!smoke)runtime.start()
  let dockExitScheduled=false
  const dockExit=(restart:boolean)=>{if(dockExitScheduled||cleaned)return;dockExitScheduled=true;setTimeout(()=>{if(cleaned)return;if(restart){if(smoke)return;app.relaunch({args:[...(app.isPackaged?[]:[app.getAppPath()]),'--pssa-background']})}app.quit()},150)}
  let dockDescriptor:DockDescriptor|undefined
  {
   dockControl=new DockControl(directory,process.execPath,{
    state:()=>{const a=activeAlerts.state();return {version:app.getVersion(),volume:a.queue.settings.volume,muted:a.queue.settings.muted,pending:a.queue.pendingCount,twitch:a.twitch.phase,overlayUrl:a.twitch.overlayUrl,overlayClients:a.twitch.clients}},
    volume:value=>{activeAlerts.queueCommand({type:'settings',settings:{...activeAlerts.state().queue.settings,volume:value}})},
    mute:value=>{activeAlerts.queueCommand({type:'settings',settings:{...activeAlerts.state().queue.settings,muted:value}})},
    queueState:()=>activeAlerts.state().queue,queueCommand:command=>{activeAlerts.queueCommand(command)},
    test:()=>{activeAlerts.queueCommand({type:'test'})},reload:()=>{activeAlerts.reloadOverlay()},show:()=>reveal(),quit:()=>dockExit(false),restart:()=>dockExit(true)
   });try{dockDescriptor=await dockControl.start()}catch(e){dockControl.stop();if(smoke)throw e;log('dock-control-unavailable')}
  }
  if(!smoke&&(process.argv.includes('--pssa-background')||runtime.state().mode==='background'&&tray)){backgrounded=true;log('ready');return}
  await showWindow(!smoke)
  const activeWindow=window
  if(!activeWindow)throw Error('Renderer unavailable')
  log('ready')
  if (smoke) {
    const child=launchNodeAgent(join(directory,'agent-smoke'),process.execPath,[],__dirname,true,app.getVersion())
    await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('Node Agent smoke timeout'))},12000);child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('Node Agent smoke failed'))})})
    // Exercise the actual preload and IPC bridge in the loaded renderer.
    const newFeatures=await activeWindow.webContents.executeJavaScript('window.pssa.runtimeState().then(async p=>(await window.pssa.runtimeSave({...p,theme:"vivionyx"})).theme==="vivionyx"&&(await window.pssa.runtimeSave({...p,theme:"pssa"})).theme==="pssa"&&!(await window.pssa.measurementState()).active&&Array.isArray(await window.pssa.crashState()))')
    if(newFeatures!==true)throw Error('New feature IPC smoke failed')
    const revisionCheck=await activeWindow.webContents.executeJavaScript('window.pssa.alertPoll(-1).then(async first=>!!first.state&&(await window.pssa.alertPoll(first.revision)).state===null)')
    if(revisionCheck!==true)throw Error('Alert snapshot revision smoke failed')
    if(!(await activeWindow.webContents.executeJavaScript('window.pssa.alertState().then(s=>s.twitch.publicLogin===true)')))throw Error('Public Twitch client missing in build')
    // Exercise React handlers in Chromium, not just the underlying moveNode helper.
    console.log('PSSA smoke: navigation');
    const navSmoke=await activeWindow.webContents.executeJavaScript(`(async()=>{
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const until=async fn=>{for(let i=0;i<100;i++){const result=await fn();if(result)return result;await sleep(50)}throw Error('Navigation UI timeout')};
      await until(()=>document.querySelector('[data-nav-id="studio"]')&&!document.querySelector('[data-nav-id="studio"]').disabled);
      const local=[...document.querySelectorAll('button')].find(b=>b.textContent==='Uruchom bez logowania');local?.click();
      await until(()=>!document.querySelector('.runtime-modal'));
      if(document.querySelector('[data-nav-id="settings"]'))throw Error('Settings still in sidebar');
      const source=document.querySelector('[data-nav-id="studio"]'),target=document.querySelector('[data-nav-id="assets"]');
      if(!source.draggable||!target.draggable)throw Error('Drag disabled outside edit mode');
      const dataTransfer=new DataTransfer();
      source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer}));
      const rect=target.getBoundingClientRect();
      target.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer,clientY:rect.top+rect.height/2}));
      target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientY:rect.top+rect.height/2}));
      await until(async()=> (await window.pssa.getLayout()).navigation.nodes.find(n=>n.id==='assets')?.children.some(n=>n.id==='studio'));
      document.querySelector('.sidebar-bottom button[aria-label="Ustawienia"]').click();
      await until(()=>document.querySelectorAll('.settings-section').length===8);
      const sections=[...document.querySelectorAll('.settings-section')];
      if(sections.length!==8||sections.some(s=>s.open)||!sections[0].textContent.includes('Ukryj zakładki'))throw Error('Settings not collapsed');
      sections[0].querySelector('summary').click();if(!sections[0].open)throw Error('Settings disclosure failed');
      if(!sections.some(s=>s.querySelector('summary span').textContent==='Logowanie zaawansowane'))throw Error('Advanced login missing');
      const updates=sections.find(s=>s.querySelector('summary span').textContent==='Aktualizacje');if(!updates)throw Error('Update settings missing');updates.querySelector('summary').click();
      updates.querySelectorAll('button')[0].click();
      const updateButton=await until(()=>[...updates.querySelectorAll('button')].find(b=>b.textContent==='Aktualizuj PSSA'&&!b.disabled));
      if(!document.querySelector('.update-banner'))throw Error('Manual check did not update global banner');
      const group=document.querySelector('[data-nav-id="assets"]'),sidebarToggle=document.querySelector('[aria-label="Zwiń / rozwiń menu"]');if(!group||!sidebarToggle)throw Error('Sidebar controls missing');if(group.getAttribute('aria-expanded')==='true')group.click();await until(()=>!document.querySelector('[data-nav-id="studio"]'));sidebarToggle.click();await until(()=>sidebarToggle.getAttribute('aria-expanded')==='false');if(document.querySelector('[data-nav-id="studio"]'))throw Error('Collapsed category leaked its icons');sidebarToggle.click();await until(()=>sidebarToggle.getAttribute('aria-expanded')==='true');document.querySelector('[data-nav-id="assets"]').click();await until(()=>document.querySelector('[data-nav-id="studio"]'));
      updateButton.click();const popup=await until(()=>document.querySelector('.update-dialog[open]'));if(!popup.textContent.includes('2.0.0-rc.999')||!popup.textContent.includes('Test aktualizacji')||![...popup.querySelectorAll('button')].some(b=>b.textContent==='Pobierz aktualizację'))throw Error('Update popup incomplete');const download=[...popup.querySelectorAll('button')].find(b=>b.textContent==='Pobierz aktualizację');if(!download||download.disabled)throw Error('Update download button disabled');download.click();await until(()=>{const status=popup.querySelector('footer [role="status"]');return !download.disabled&&status&&(/Test pobierania: kontrolowany błąd instalatora|Instalator dostępny dla Windows x64/.test(status.textContent))});popup.querySelector('[aria-label="Zamknij"]').click();await until(()=>!document.querySelector('.update-dialog[open]'));
      document.querySelector('[data-nav-id="integrations"]').click();
      await until(()=>document.querySelector('.page-header h1')?.textContent==='Konfiguracja');
      return !document.querySelector('input[type="password"][autocomplete="off"][required]');
    })()`);
    if(navSmoke!==true)throw Error('Navigation renderer smoke failed');
    console.log('PSSA smoke: Shiroe literary theme');
    if(await activeWindow.webContents.executeJavaScript("(async()=>{\n const sleep=ms=>new Promise(r=>setTimeout(r,ms));const until=async(fn,label)=>{for(let i=0;i<120;i++){if(await fn())return;await sleep(50)}throw Error('Shiroe theme timeout: '+label)};\n document.querySelector('.sidebar-bottom button[aria-label=\"Ustawienia\"]').click();\n await until(()=>document.querySelector('[data-preview=\"shiroe\"]'),'skin selector');\n const preview=document.querySelector('[data-preview=\"shiroe\"]');\n const section=preview.closest('details');if(!section.open)section.querySelector('summary').click();\n const choose=preview.closest('button');await until(()=>!choose.disabled,'enabled selector');\n const fits=el=>{const i=el.querySelector('img');if(!i||!i.naturalWidth||!i.naturalHeight)return false;const a=el.getBoundingClientRect(),b=i.getBoundingClientRect();return a.width>0&&a.height>0&&b.left>=a.left-1&&b.top>=a.top-1&&b.right<=a.right+1&&b.bottom<=a.bottom+1&&getComputedStyle(i).objectFit==='contain'&&i.naturalHeight>i.naturalWidth};\n await until(()=>fits(preview.querySelector('.image-logo')),'selector icon');\n choose.click();await until(()=>document.querySelector('.app').dataset.theme==='shiroe','applied theme');\n await until(()=>['.title-brand .image-logo','.account-avatar.image-logo'].every(s=>fits(document.querySelector(s))),'header/profile image');\n const app=document.querySelector('.app');if(getComputedStyle(app).getPropertyValue('--bg').trim()!=='#201913'||getComputedStyle(app).getPropertyValue('--gold').trim()!=='#dfc49c'||!getComputedStyle(app).getPropertyValue('--display').includes('Palatino'))throw Error('Shiroe palette or typeface incorrect');\n if((await window.pssa.runtimeState()).theme!=='shiroe')throw Error('Shiroe preference not saved');\n const toggle=document.querySelector('[aria-label=\"Zwiń / rozwiń menu\"]');const collapsed=toggle.getAttribute('aria-expanded')==='false';toggle.click();await until(async()=> (await window.pssa.getLayout()).collapsed!==collapsed&&fits(document.querySelector('.account-avatar.image-logo')),'collapsed artwork');toggle.click();await until(async()=> (await window.pssa.getLayout()).collapsed===collapsed,'restore sidebar');\n document.querySelector('[data-preview=\"pssa\"]').closest('button').click();await until(()=>app.dataset.theme==='pssa','restore default');\n if((await window.pssa.runtimeState()).theme!=='pssa')throw Error('Default theme not restored');\n document.querySelector('[data-nav-id=\"integrations\"]').click();await until(()=>document.querySelector('.page-header h1')?.textContent==='Konfiguracja','restore previous module');\n return true;\n})()")!==true)throw Error('Shiroe renderer smoke failed');
    const originalSize=activeWindow.getSize();
    const oldRaid=activeAlerts.state().rules.find(r=>r.key==='raid');if(!oldRaid)throw Error('Raid rule missing');
    try{activeAlerts.save({...oldRaid,title:'DługiAlert'.repeat(18),template:'DługiTekst'.repeat(45)},'default');if(activeAlerts.test('raid')!==1)throw Error('Long queue fixture failed')}finally{activeAlerts.save(oldRaid,'default')}
    const longAlert=activeAlerts.state().queue.pending.find(x=>x.key==='raid');if(!longAlert)throw Error('Long queue fixture missing');
    activeWindow.setSize(710,440);
    console.log('PSSA smoke: compact queue');
    const queueSmoke=await activeWindow.webContents.executeJavaScript(`(async()=>{
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));const until=async fn=>{for(let i=0;i<100;i++){if(await fn())return;await sleep(50)}throw Error('Queue UI timeout')};
      document.querySelector('[data-nav-id="queue"]').click();await until(()=>document.querySelector('.queue-page .queue-row')?.textContent.includes('DługiAlert'));
      const titles=()=>[...document.querySelectorAll('.queue-page .panel-heading h2')].map(e=>e.textContent);
      if(titles()[0]!=='Aktualnie odtwarzany'||!titles()[1].startsWith('Oczekujące')||titles()[2]!=='Historia alertów'||titles()[3]!=='Działanie alertów')throw Error('Queue panel order');
      const toggleQueue=()=>document.querySelector('[data-queue-toggle]');
      if(!toggleQueue()||toggleQueue().getBoundingClientRect().top>document.querySelector('.queue-board').getBoundingClientRect().top)throw Error('Queue toggle must be above the board');
      if((await window.pssa.alertState()).queue.settings.paused){toggleQueue().click();await until(async()=>!(await window.pssa.alertState()).queue.settings.paused)}
      toggleQueue().click();await until(async()=> (await window.pssa.alertState()).queue.settings.paused&&toggleQueue().textContent.includes('Wznów'));
      toggleQueue().click();await until(async()=> !(await window.pssa.alertState()).queue.settings.paused&&toggleQueue().textContent.includes('Pauza'));
      const button=[...document.querySelectorAll('.queue-page button')].find(e=>e.textContent==='Dodaj testowy alert');button.click();await until(()=>[...document.querySelectorAll('.queue-page .queue-row')].some(e=>e.textContent.includes('Testowy alert')));
      if(!document.querySelector('.queue-page [role=status]')?.textContent.includes('oczekują'))throw Error('Offline queue message missing');
      const fits=()=>[...document.querySelectorAll('.content,.queue-page,.queue-page .panel')].every(e=>e.scrollWidth<=e.clientWidth+1);
      if(!fits())throw Error('Small queue overflow');
      if(document.querySelector('[data-nav-id="activity"]'))throw Error('Duplicate Activity module visible');const columns=[...document.querySelectorAll('.queue-view-controls button')].find(b=>b.textContent==='Kolumny');columns.click();await until(()=>document.querySelectorAll('.queue-column-grip').length===3);[...document.querySelectorAll('.queue-view-controls button')].find(b=>b.textContent==='Pionowy').click();await until(()=>!document.querySelector('.queue-board-columns'));return true;
    })()`);
    if(queueSmoke!==true)throw Error('Queue renderer smoke failed');
    console.log('PSSA smoke: logo and guided help');
    if(await activeWindow.webContents.executeJavaScript("(async()=>{\n const sleep=ms=>new Promise(r=>setTimeout(r,ms));const until=async(f,label)=>{for(let i=0;i<100;i++){const v=await f();if(v)return v;await sleep(50)}throw Error('Help/tour timeout: '+label)};\n const launch=()=>document.querySelector('[data-help-launch]');\n const logoFits=()=>[...document.querySelectorAll('.title-brand .image-logo,.account-avatar.image-logo')].length===2&&[...document.querySelectorAll('.title-brand .image-logo,.account-avatar.image-logo')].every(e=>{const i=e.querySelector('img'),a=e.getBoundingClientRect(),b=i.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return i.naturalWidth>0&&i.naturalHeight>0&&b.left>=a.left-1&&b.top>=a.top-1&&b.right<=a.right+1&&b.bottom<=a.bottom+1&&a.left>=p.left-1&&a.right<=p.right+1&&a.top>=p.top-1&&a.bottom<=p.bottom+1&&getComputedStyle(i).objectFit==='contain'});\n await until(logoFits,'original logo');\n const toggle=document.querySelector('[aria-label=\"Zwiń / rozwiń menu\"]');\n await until(async()=> (await window.pssa.getLayout()).page==='queue','queue navigation persisted');\n const initiallyCollapsed=toggle.getAttribute('aria-expanded')==='false';\n const checkCollapsed=async expected=>toggle.getAttribute('aria-expanded')===String(!expected)&&(await window.pssa.getLayout()).collapsed===expected&&logoFits();\n toggle.click();await until(()=>checkCollapsed(!initiallyCollapsed),'first menu toggle persisted and logo fits');\n toggle.click();await until(()=>checkCollapsed(initiallyCollapsed),'second menu toggle persisted and logo fits');\n const before=JSON.stringify(await window.pssa.getLayout());\n const storage=()=>JSON.stringify(['pssa.queue.mode','pssa.queue.widths','pssa.studio.sizes'].map(k=>[k,localStorage.getItem(k)]));\n const beforeStorage=storage();\n launch().click();await until(()=>document.querySelector('.pssa-help[open]'),'help');\n if(document.querySelectorAll('[data-help-page]').length!==12)throw Error('Missing help modules');\n document.querySelector('[data-help-page=\"settings\"]').click();await until(()=>document.querySelectorAll('[data-help-setting]').length===9,'settings help');\n document.querySelector('[aria-label=\"Zamknij instrukcję\"]').click();\n for(const page of ['alerts','analytics','dashboard','studio','queue','rewards']){\n  launch().click();await until(()=>document.querySelector('[data-help-page=\"'+page+'\"]'),'help '+page);document.querySelector('[data-help-page=\"'+page+'\"]').click();await until(()=>document.querySelector('[data-help-start]'),'start');document.querySelector('[data-help-start]').click();\n  const d=await until(()=>document.querySelector('.pssa-tour[open][data-tour-page=\"'+page+'\"]'),'tour '+page);\n  await until(()=>d.querySelector('.tour-hole').getBoundingClientRect().width>0,'spotlight');\n  const spot=d.querySelector('.tour-hole'),bubble=d.querySelector('.tour-bubble');\n  const fits=el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&r.width>0&&r.height>0};\n  await until(()=>fits(spot)&&fits(bubble),'spotlight and bubble within viewport');\n  if(page==='queue'){\n   await sleep(200);\n   const target=document.querySelector('[data-tour=\"queue-layout\"]');\n   const old=spot.getBoundingClientRect().width;\n   if(target){target.style.width=Math.max(20,target.getBoundingClientRect().width-25)+'px';await until(()=>Math.abs(spot.getBoundingClientRect().width-old)>1,'spotlight reacts to target resize');target.style.width='';}\n   window.dispatchEvent(new Event('resize'));await until(()=>fits(spot)&&fits(bubble),'spotlight after resize');\n  }\n  d.querySelector('[data-tour-next]').click();await until(()=>d.querySelector('[data-tour-counter]').textContent.startsWith('2 /'),'next');d.querySelector('[data-tour-back]').click();await until(()=>d.querySelector('[data-tour-counter]').textContent.startsWith('1 /'),'back');\n  for(let i=0;i<12&&d.open;i++){d.querySelector('[data-tour-next]').click();await sleep(60)}\n  await until(()=>!document.querySelector('.pssa-tour[open]'),'finish');\n  if(!launch())throw Error('Help launch missing');\n  const afterPage=JSON.stringify(await window.pssa.getLayout());if(afterPage!==before)throw Error('Tour '+page+' changed persisted layout: before='+before+' after='+afterPage);\n  if(storage()!==beforeStorage)throw Error('Tour '+page+' changed local layout preferences');\n }\n launch().click();await until(()=>document.querySelector('[data-help-page=\"queue\"]'),'restart');document.querySelector('[data-help-page=\"queue\"]').click();await until(()=>document.querySelector('[data-help-start]'),'restart button');document.querySelector('[data-help-start]').click();const d=await until(()=>document.querySelector('.pssa-tour[open]'),'restart tour');d.querySelector('[data-tour-skip]').click();await until(()=>!document.querySelector('.pssa-tour[open]'),'skip');\n launch().click();const h=await until(()=>document.querySelector('.pssa-help[open]'),'cancel');h.dispatchEvent(new Event('cancel',{cancelable:true}));await until(()=>!document.querySelector('.pssa-help[open]'),'cancel close');\n const after=JSON.stringify(await window.pssa.getLayout());\n if(after!==before)throw Error('Tour modified persisted layout: before='+before+' after='+after);\n if(storage()!==beforeStorage)throw Error('Tour modified local layout preferences: before='+beforeStorage+' after='+storage());\n return true;\n})()")!==true)throw Error('Help/tour renderer smoke failed');
    activeAlerts.queueCommand({type:'skip',id:longAlert.id});
    activeAlerts.save({...oldRaid,key:'reward:smoke-reward',title:'Nagroda testowa '.repeat(10)},'default')
    console.log('PSSA smoke: compact alert and reward editors');
    const cardSmoke=await activeWindow.webContents.executeJavaScript(`(async()=>{
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const until=async(fn,label)=>{for(let i=0;i<150;i++){const v=fn();if(v)return v;await sleep(50)}throw Error('Card UI timeout: '+label)};
      for(const [page,heading] of [['alerts','Alerty'],['rewards','Nagrody']]){
       const nav=document.querySelector('[data-nav-id="'+page+'"]');if(!nav)throw Error('Missing navigation: '+page);nav.click();
       const tile=await until(()=>document.querySelector('.rule-grid[data-page="'+page+'"] .rule-tile'),page+' tiles');
       if(!tile.querySelector('.rule-tile-art'))throw Error('Tile icon missing: '+page);
       tile.click();
       const d=await until(()=>document.querySelector('.rule-dialog[open]'),page+' editor');
       await sleep(200);
       const hints=d.querySelector('[data-variable-hints]')?.textContent;if(!hints?.includes('{user} (')||page==='rewards'&&(!hints.includes('{reward} (nazwa nagrody)')||hints.includes('{viewers}')))throw Error('Contextual variable hints missing: '+page+' '+hints);
       const body=d.querySelector('.rule-dialog-body'),footer=d.querySelector('.rule-dialog-footer'),r=d.getBoundingClientRect(),fr=footer.getBoundingClientRect();
       const sizes=JSON.stringify({page,viewport:[innerWidth,innerHeight],dialog:[r.x,r.y,r.width,r.height],footer:[fr.x,fr.y,fr.width,fr.height],body:[body.clientWidth,body.clientHeight,body.scrollWidth,body.scrollHeight]});
       if(r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1||fr.bottom>r.bottom+1||fr.top<r.top||body.clientHeight<40||body.scrollWidth>body.clientWidth+1)throw Error('Editor exceeds window: '+sizes);
       if(!footer.querySelector('button[type=submit]'))throw Error('Editor save missing: '+page);
       body.scrollTop=body.scrollHeight;
       if(body.scrollHeight>body.clientHeight+5&&body.scrollTop===0)throw Error('Editor does not scroll: '+sizes);
       d.querySelector('[aria-label="Zamknij edycję"]').click();await until(()=>!document.querySelector('.rule-dialog[open]'),page+' editor close');
      }
      document.querySelector('[data-nav-id="queue"]').click();await until(()=>document.querySelector('.queue-page'), 'return to queue');return true
    })()`);
    if(cardSmoke!==true)throw Error('Alert/reward card renderer smoke failed');

    activeWindow.setSize(originalSize[0]!,originalSize[1]!);
    activeWindow.setSize(1366,768);
    const studioSmoke=await activeWindow.webContents.executeJavaScript(`(async()=>{const wait=async(f,label='control')=>{for(let i=0;i<150;i++){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,50))}throw Error('Studio controls timeout: '+label)};document.querySelector('[data-nav-id="studio"]').click();await wait(()=>document.querySelector('.studio-pro'));await new Promise(r=>setTimeout(r,250));const content=document.querySelector('.content--studio'),timeline=document.querySelector('.studio-timeline'),canvas=document.querySelector('.studio-canvas');const cr=content.getBoundingClientRect(),tr=timeline.getBoundingClientRect(),vr=canvas.getBoundingClientRect();if(tr.bottom>cr.bottom+2||vr.bottom>tr.top||vr.height<80||content.scrollHeight>content.clientHeight+2)throw Error('Studio desktop geometry '+JSON.stringify({viewport:[innerWidth,innerHeight],content:[cr.y,cr.height],timeline:[tr.y,tr.height],canvas:[vr.y,vr.height],scroll:[content.scrollHeight,content.clientHeight]}));const zoomWrap=document.querySelector('.studio-canvas-wrap'),zoomReset=document.querySelector('.studio-zoom-reset'),ratio=canvas.style.aspectRatio,baseWidth=canvas.getBoundingClientRect().width;const wheel=new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY:-120,clientX:vr.left+vr.width/2,clientY:vr.top+vr.height/2});zoomWrap.dispatchEvent(wheel);if(!wheel.defaultPrevented)throw Error('Ctrl wheel default not prevented');await wait(()=>canvas.getBoundingClientRect().width>baseWidth*1.1&&zoomReset.textContent!=='100%','preview zoom in');if(canvas.style.aspectRatio!==ratio)throw Error('Zoom changed scene aspect ratio');zoomReset.click();await wait(()=>Math.abs(canvas.getBoundingClientRect().width-baseWidth)<1&&zoomReset.textContent==='100%','reset preview zoom');document.querySelector('[aria-label="Alert / nagroda"]').click();const projectDialog=await wait(()=>document.querySelector('.visual-picker-dialog[open]'),'project picker');if(!projectDialog.querySelector('[data-project-key="raid"]')||!projectDialog.querySelector('[data-project-key="follow"]'))throw Error('Project cards missing');projectDialog.querySelector('[aria-label="Zamknij wybór"]').click();await wait(()=>!document.querySelector('.visual-picker-dialog[open]'),'project picker close');const add=[...document.querySelectorAll('.studio-add button')].find(b=>b.textContent.includes('Tekst'));add.click();const tokens=await wait(()=>document.querySelector('.studio-token-editor'),'token editor');if(!tokens.querySelector('[data-variable="alert"]'))throw Error('Default variable chip missing');const fontSize=await wait(()=>[...document.querySelectorAll('.studio-fieldset label')].find(l=>l.firstChild?.textContent==='Rozmiar fontu')?.querySelector('input'),'font size input');const setFontSize=async value=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(fontSize,value);fontSize.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,40));if(fontSize.value!==value)throw Error('Number field changed intermediate value '+value+' to '+fontSize.value)};fontSize.focus();await setFontSize('');await setFontSize('1');await setFontSize('12');await setFontSize('120');fontSize.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));const renderedFont=n=>[...document.querySelectorAll('.studio-render div')].some(e=>e.style.fontSize===n+'px');await wait(()=>fontSize.value==='120'&&renderedFont(120),'committed font size');const finishFontBlur=()=>{fontSize.blur();fontSize.dispatchEvent(new FocusEvent('focusout',{bubbles:true}))};fontSize.focus();await setFontSize('1');finishFontBlur();await wait(()=>fontSize.value==='8'&&renderedFont(8),'clamped font size on blur');fontSize.focus();await setFontSize('');finishFontBlur();await wait(()=>fontSize.value==='8'&&renderedFont(8),'restore empty field');fontSize.focus();await setFontSize('99');fontSize.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await wait(()=>fontSize.value==='8'&&renderedFont(8),'cancel number edit');finishFontBlur();document.querySelector('[aria-label="Wstaw zmienną"]').click();const variableMenu=await wait(()=>document.querySelector('.studio-variable-menu'),'contextual variable menu');if(!variableMenu.textContent.includes('{alert} (treść alertu)')||!variableMenu.textContent.includes('{user} ('))throw Error('Contextual studio labels missing');document.querySelector('[aria-label="Wstaw zmienną"]').click();const fontButton=[...document.querySelectorAll('.studio-fieldset button')].find(b=>b.textContent.includes('Segoe UI'));fontButton?.click();if(fontButton){const fonts=await wait(()=>document.querySelector('.studio-font-dialog[open]'),'font dialog');if(!fonts.querySelector('.studio-font-card'))throw Error('Font preview missing');fonts.querySelector('[aria-label="Zamknij fonty"]').click()}if(document.querySelectorAll('.studio-splitter').length!==3||[...document.querySelectorAll('.studio-splitter')].some(e=>!e.getBoundingClientRect().width||!e.getBoundingClientRect().height))throw Error('Studio splitters missing or hidden');const clip=await wait(()=>document.querySelector('.studio-clip.selected .studio-clip-move'),'selected clip');const track=clip.closest('.studio-track'),bounds=track.getBoundingClientRect();clip.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:bounds.left+bounds.width*.4}));await wait(()=>track.querySelectorAll('.studio-key').length===2,'two keyframes');const scrub=document.querySelector('.studio-scrub');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(scrub,'1000');scrub.dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>document.querySelector('.studio-hit-passive .studio-move'),'scrub mode');document.querySelector('.studio-hit-passive .studio-move').click();await wait(()=>document.querySelector('.studio-hit.selected .studio-resize'),'direct edit mode');const edge=document.querySelector('.studio-hit.selected .crop-right');if(!edge||getComputedStyle(edge).cursor!=='ew-resize')throw Error('Edge cursor missing');const count=document.querySelectorAll('.studio-layer').length;const editField=document.querySelector('.studio-token-editor');if(editField){editField.focus();editField.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,50));if(document.querySelectorAll('.studio-layer').length!==count)throw Error('Delete in text removed layer')}const selectedMove=document.querySelector('.studio-hit.selected .studio-move');selectedMove.focus();selectedMove.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));await wait(()=>document.querySelectorAll('.studio-layer').length===count-1,'Delete layer from preview');window.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));await wait(()=>document.querySelectorAll('.studio-layer').length===count,'Undo delete');const bg=document.querySelector('[aria-label="Tło podglądu"]');bg.value='color';bg.dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>document.querySelector('[aria-label="Kolor tła podglądu"]'));[...document.querySelectorAll('.studio-commandbar button')].find(b=>b.textContent.includes('Szablony')).click();const input=await wait(()=>document.querySelector('[aria-label="Nazwa szablonu"]'));const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Smoke template');input.dispatchEvent(new Event('input',{bubbles:true}));const save=await wait(()=>[...document.querySelectorAll('.studio-templatebar button')].find(b=>b.textContent==='Zapisz szablon'&&!b.disabled));save.click();document.querySelector('[aria-label="Szablon"]').click();const templateDialog=await wait(()=>document.querySelector('.visual-picker-dialog[open]'),'template picker');const template=await wait(()=>[...templateDialog.querySelectorAll('[data-template-id]')].find(b=>b.textContent.includes('Smoke template')),'saved template card');template.click();await wait(()=>template.getAttribute('aria-pressed')==='true','template selection');[...templateDialog.querySelectorAll('button')].find(b=>b.textContent==='Wybierz szablon').click();await wait(()=>document.querySelector('[aria-label="Szablon"]').textContent.includes('Smoke template'),'selected template');document.querySelector('[data-nav-id="queue"]').click();await wait(()=>document.querySelector('.queue-page'));return true})()`);
    if(studioSmoke!==true)throw Error('Studio editor smoke failed');
    activeWindow.setSize(originalSize[0]!,originalSize[1]!);
    if(!(await activeWindow.webContents.executeJavaScript('new Promise(r=>setTimeout(()=>r([...document.querySelectorAll(".content,.queue-page,.queue-page .panel")].every(e=>e.scrollWidth<=e.clientWidth+1)),150))')))throw Error('Large queue overflow');
    console.log('PSSA smoke: IPC and database');
    const checks=await activeWindow.webContents.executeJavaScript(`(async()=>{
      const status=await window.pssa.getStatus(), expected=${SCHEMA_VERSION};
      const checks={database:status.database==="ready",schema:status.schemaVersion===expected};
      checks.compact=await window.pssa.setCompact(true) && (await window.pssa.getStatus()).compact===true;
      checks.layout=(await window.pssa.setLayout({...await window.pssa.getLayout(),page:"settings",sidebarWidth:280})).page==="settings"&&(await window.pssa.getLayout()).sidebarWidth===280;
      const alerts=await window.pssa.alertState();
      checks.rules=alerts.rules.length>=8;checks.overlay=new URL(alerts.twitch.overlayUrl).hostname==="127.0.0.1"&&new URL(alerts.twitch.overlayUrl).port!=="18766";checks.pending=alerts.queue.pendingCount===1;
      checks.obs=(await window.pssa.obsState()).phase==="offline";checks.live=(await window.pssa.liveState()).phase==="disconnected";checks.channels=(await window.pssa.analyticsChannels()).length===0;checks.assets=(await window.pssa.libraryState()).assets.length===0;
      checks.analytics=(await window.pssa.analyticsReport({channel:"42",from:1700000000000,to:1700604800000,category:"",source:"all"})).current.sessions===0;
      checks.runtime=(await window.pssa.runtimeState()).mode==="studio";checks.diagnostics=(await window.pssa.diagnostics()).schema===expected;
      return checks
    })()`);
    if(!checks||Object.values(checks).some(v=>v!==true))throw Error('IPC/database smoke failed: '+JSON.stringify(checks))
    // Load the real served overlay in a separate isolated Chromium window and wait for ACK.
    const preview=new BrowserWindow({show:false,width:640,height:360,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,autoplayPolicy:'no-user-gesture-required'}})
    preview.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    preview.webContents.on('will-navigate',event=>event.preventDefault())
    try{
      await preview.loadURL(activeAlerts.state().twitch.overlayUrl)
      const deadline=Date.now()+20000
      let done=false,seen=false,audioPlayed=false
      while(Date.now()<deadline){
        const history=activeAlerts.state().queue.history
        if(history.some(x=>x.source==='test'&&x.status==='failed'))throw Error('Overlay smoke failed')
        if(history.some(x=>x.source==='test'&&x.status==='done')){done=true;break}
        if(await preview.webContents.executeJavaScript('document.getElementById("stage")?.textContent?.includes("Test PSSA") === true'))seen=true
        if(await preview.webContents.executeJavaScript('(()=>{const a=document.querySelector("#stage audio");return !!a&&a.readyState>=2&&!a.paused&&a.currentTime>0&&Math.abs(a.duration-.75)<.05&&a.volume===1})()'))audioPlayed=true
        await new Promise(resolve=>setTimeout(resolve,100))
      }
      if(!done||!seen||!audioPlayed)throw Error('Overlay smoke missing render, audio playback or ACK')
      // Deterministic PNG in isolated smoke directory.
      const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGN8fMCDgRTARJLqUQ2jGoaUBgAQ3wILGYFI4wAAAABJRU5ErkJggg==','base64')
      const asset=createHash('sha256').update(png).digest('hex')+'.png'
      mkdirSync(join(directory,'media'),{recursive:true});writeFileSync(join(directory,'media',asset),png)
      const wav=Buffer.from(testTone);wav.writeInt16LE(42,44)
      const input=join(directory,'smoke-import.wav');writeFileSync(input,wav)
      const imported=await activeAlerts.importDroppedMedia(input);if(imported.kind!=='audio'||imported.name!=='smoke-import.wav')throw Error('Dropped media import failed');const audio=imported.id;activeDb.prepare("UPDATE settings SET value=replace(value,?,?) WHERE key='library.v1'").run('smoke-import.wav','Smoke sound.wav');rememberAsset(activeDb,asset,'Smoke image.png')
      const selection=await activeWindow.webContents.executeJavaScript(`(async()=>{const wait=async(f,label)=>{for(let i=0;i<120;i++){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,50))}throw Error('Library smoke timeout: '+label)};document.querySelector('[data-nav-id="alerts"]').click();const tile=await wait(()=>[...document.querySelectorAll('.rule-tile')].find(b=>b.querySelector('strong')?.textContent==='Follow'),'alert');tile.click();const audioTrigger=await wait(()=>document.querySelector('[aria-label="Biblioteka audio"]'),'audio picker');audioTrigger.click();const audioDialog=await wait(()=>document.querySelector('.visual-picker-dialog[open]'),'audio dialog');const audioTile=await wait(()=>audioDialog.querySelector('[data-asset-id="${audio}"]'),'audio card');audioTile.click();await wait(()=>audioDialog.querySelector('audio')?.getAttribute('src')?.endsWith('${audio}'),'audio preview');if(!audioDialog.textContent.includes('Dodaj z PC'))throw Error('PC import missing');const confirmAudio=await wait(()=>[...audioDialog.querySelectorAll('button')].find(b=>b.textContent==='Wybierz dźwięk'&&!b.disabled),'confirm audio');confirmAudio.click();await wait(()=>audioTrigger.textContent.includes('Smoke sound.wav')&&!audioTrigger.disabled,'assigned audio');const image=await wait(()=>document.querySelector('[aria-label="Biblioteka image"]:not(:disabled)'),'image picker');image.click();const picker=await wait(()=>document.querySelector('.visual-picker-dialog[open]'),'library picker');const tileImage=await wait(()=>picker.querySelector('[data-asset-id="${asset}"]'),'image card');await wait(()=>tileImage.querySelector('img')?.naturalWidth===16,'image thumbnail');tileImage.click();const confirmImage=await wait(()=>[...picker.querySelectorAll('button')].find(b=>b.textContent==='Wybierz grafikę'&&!b.disabled),'confirm image');confirmImage.click();await wait(()=>!image.disabled&&image.textContent.includes('Smoke image.png'),'assigned image');document.querySelector('.rule-dialog button[type=submit]').click();await wait(()=>document.querySelector('.rule-dialog-footer [role=status]')?.textContent==='Zapisano.','save');document.querySelector('.rule-dialog [aria-label="Zamknij edycję"]').click();const rule=(await window.pssa.alertState()).rules.find(r=>r.key==='follow');return rule.audio==='${audio}'&&rule.image==='${asset}'})()`)
      if(!selection)throw Error('Library assignment smoke failed')
      const studioImage=await activeWindow.webContents.executeJavaScript(`(async()=>{const wait=async(f,label)=>{for(let i=0;i<120;i++){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,50))}throw Error('Studio image picker timeout: '+label)};document.querySelector('[data-nav-id="studio"]').click();const add=await wait(()=>[...document.querySelectorAll('.studio-add button')].find(b=>b.textContent.trim()==='Grafika'&&!b.disabled),'add image');add.click();const trigger=await wait(()=>document.querySelector('.studio-fieldset [aria-label="Biblioteka image"]:not(:disabled)'),'picker trigger');trigger.click();const picker=await wait(()=>document.querySelector('.visual-picker-dialog[open]'),'picker');const tile=await wait(()=>picker.querySelector('[data-asset-id="${asset}"]'),'image card');await wait(()=>tile.querySelector('img')?.naturalWidth===16,'preview');tile.click();const confirm=await wait(()=>[...picker.querySelectorAll('button')].find(b=>b.textContent==='Wybierz grafikę'&&!b.disabled),'confirm');confirm.click();await wait(()=>!trigger.disabled&&trigger.textContent.includes('Smoke image.png')&&[...document.querySelectorAll('.studio-render img')].some(i=>i.naturalWidth===16),'assigned scene image');document.querySelector('.studio-layer.selected>button').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));const again=await wait(()=>document.querySelector('.visual-picker-dialog[open]'),'double click picker');again.querySelector('[aria-label="Zamknij wybór"]').click();await wait(()=>!document.querySelector('.visual-picker-dialog[open]'),'picker closed');const buttons=[...document.querySelectorAll('.studio-layer>button:first-child')];if(buttons.length>1){buttons[0].click();buttons[1].dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}));await wait(()=>document.querySelectorAll('.studio-layer.selected').length===2,'multiple selected layers')}return true})()`)
      if(!studioImage)throw Error('Studio image picker smoke failed')
      const scene:Scene={version:1,width:1920,height:1080,duration:1500,layers:[{...makeLayer('image','smoke-image',1500),asset,crop:{top:10,right:5,bottom:0,left:0},keyframes:[{...sampleLayer(makeLayer('image','k1',1500),0),time:0,easing:'linear'},{...sampleLayer(makeLayer('image','k2',1500),0),x:90,time:1200,easing:'linear'}]},{...makeLayer('text','smoke-text',1500),text:'Multi-layer smoke'},{...makeLayer('audio','smoke-audio',1500),asset:audio,volume:70}]}
      const exercise=async(value:Scene,expected:'done'|'failed')=>{
        const previous=new Set(activeAlerts.state().queue.history.map(x=>x.id))
        const saved=await activeWindow.webContents.executeJavaScript('window.pssa.saveScene("raid",'+JSON.stringify(value)+',"Raid","default")')
        if(!saved?.scene||activeAlerts.test('raid')!==1)throw Error('Scene smoke setup failed')
        const until=Date.now()+12000;let rendered=false,sound=false
        while(Date.now()<until){
          const completed=activeAlerts.state().queue.history.find(x=>x.source==='test'&&!previous.has(x.id))
          if(completed){
            if(completed.status!==expected||expected==='failed'&&completed.reason!=='media-error'||expected==='done'&&(!rendered||!sound))throw Error('Scene media smoke failed')
            return
          }
          if(expected==='done'&&await preview.webContents.executeJavaScript('(()=>{const i=document.querySelector("#stage img");return !!i&&i.naturalWidth===16&&i.parentElement.style.display!=="none"&&i.parentElement.style.clipPath.startsWith("inset(10% 5%")&&parseFloat(i.parentElement.style.left)>50&&document.getElementById("stage").textContent.includes("Multi-layer smoke")})()'))rendered=true
          if(expected==='done'&&await preview.webContents.executeJavaScript('(()=>{const a=document.querySelector("#stage audio");return !!a&&!a.paused&&a.currentTime>0&&Math.abs(a.volume-.7)<.01})()'))sound=true
          await new Promise(resolve=>setTimeout(resolve,80))
        }
        throw Error('Scene media smoke timeout')
      }
      await exercise(scene,'done')
      await exercise({...scene,layers:scene.layers.map(l=>l.kind==='image'?{...l,asset:'f'.repeat(64)+'.png'}:l)},'failed')
    }finally{preview.destroy()}
    const measurement=runtime.beginMeasurement(false).active
    if(!measurement||measurement.samples!==1)throw Error('Measurement start smoke failed')
    const oldId=activeWindow.id
    const confirmSmoke=confirmInApp(activeWindow,{type:'warning',title:'Test instalatora',message:'Uruchomić instalator?',detail:'SHA256 zgodne. Instalator niepodpisany.',buttons:['Anuluj','Zainstaluj'],cancelId:0})
    const confirmUi=await activeWindow.webContents.executeJavaScript(`(async()=>{for(let i=0;i<100;i++){const d=document.querySelector('.pssa-action-confirm[open]');if(d){if(!d.textContent.includes('SHA256 zgodne')||d.getBoundingClientRect().height>390)throw Error('Confirmation content or size');d.querySelector('[data-response="0"]').click();return true}await new Promise(r=>setTimeout(r,50))}throw Error('Confirmation UI timeout')})()`)
    if(!confirmUi||(await confirmSmoke).response!==0)throw Error('Confirmation cancel failed')
    const chooseCloseInUi=async(label:string,remember=false)=>{
     activeWindow.close()
     const result=await activeWindow.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<100;i++){const v=f();if(v)return v;await new Promise(r=>setTimeout(r,50))}throw Error('Close dialog timeout')};const d=await wait(()=>document.querySelector('.pssa-close-dialog[open]'));const rect=d.getBoundingClientRect();if(rect.height>390||Math.abs(rect.top+rect.height/2-innerHeight/2)>3||Math.abs(rect.left+rect.width/2-innerWidth/2)>3)throw Error('Close dialog not compact and centered');const name=b=>(b.querySelector('strong')?.textContent??b.textContent).trim();if(!d.textContent.includes('Co chcesz zrobić?')||!['Minimalizuj','Zamknij PSSA','Wróć'].every(s=>[...d.querySelectorAll('button')].some(b=>name(b)===s)))throw Error('Close dialog choices missing');if(${JSON.stringify(remember)})d.querySelector('input[type=checkbox]').click();await new Promise(r=>setTimeout(r,40));[...d.querySelectorAll('button')].find(b=>name(b)===${JSON.stringify(label)}).click();await wait(()=>!document.querySelector('.pssa-close-dialog[open]'));return true})()`)
     if(!result)throw Error('Close dialog action failed')
    }
    await chooseCloseInUi('Wróć',true);if(closeBehavior(activeDb)!=='ask')throw Error('Back stored preference');if(activeWindow.isDestroyed()||backgrounded||window!==activeWindow)throw Error('Cancel close did not preserve window')
    await chooseCloseInUi('Minimalizuj',true);if(closeBehavior(activeDb)!=='minimize')throw Error('Remember choice failed');if(activeWindow.isDestroyed()||!backgrounded||window!==activeWindow||activeWindow.isVisible())throw Error('Tray hide did not preserve window')
    await showWindow(false);if(backgrounded||window!==activeWindow)throw Error('Tray restore did not reuse window')
    activeWindow.close();if(!backgrounded||activeWindow.isDestroyed())throw Error('Remembered close behavior failed');await showWindow(false)
    const resetClose=await activeWindow.webContents.executeJavaScript(`(async()=>{document.querySelector('.sidebar-bottom [aria-label="Ustawienia"]').click();for(let i=0;i<100;i++){const select=document.querySelector('[aria-label="Zamykanie okna"]');if(select){const section=select.closest('details');if(section&&!section.open)section.querySelector('summary').click();if(select.value!=='minimize')throw Error('Saved close setting not displayed');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'ask');select.dispatchEvent(new Event('change',{bubbles:true}));for(let j=0;j<100;j++){if(await window.pssa.closeBehavior()==='ask')return true;await new Promise(r=>setTimeout(r,30))}}await new Promise(r=>setTimeout(r,50))}return false})()`);if(!resetClose)throw Error('Reset close preference failed')
    hibernate();if(window||!activeWindow.isDestroyed())throw Error('Background did not release window')
    if(!dockDescriptor)throw Error('Dock descriptor unavailable');
    const descriptor=dockDescriptor;
    const control=(command:string,value?:unknown)=>new Promise<any>((resolve,reject)=>{const address=process.platform==='win32'?'\\\\.\\pipe\\'+descriptor.pipe:descriptor.pipe;const s=createConnection(address);let response='';s.setTimeout(3000,()=>{s.destroy();reject(Error('Dock smoke timeout'))});s.on('error',reject);s.on('connect',()=>s.write(JSON.stringify({token:descriptor.token,command,value})+'\n'));s.on('data',b=>response+=b.toString());s.on('end',()=>{try{resolve(JSON.parse(response))}catch(e){reject(e)}})});
    if(!(await control('volume',35)).ok||activeAlerts.state().queue.settings.volume!==35||window)throw Error('Dock volume in background failed');
    if(!(await control('queue-pause',true)).state?.queue?.paused||!activeAlerts.state().queue.settings.paused)throw Error('Dock queue pause failed');
    if(!(await control('queue-status')).state?.queue?.paused||!(await control('queue-pause',false)).ok||activeAlerts.state().queue.settings.paused)throw Error('Dock queue resume failed');
    if(!(await control('mute',true)).state?.muted||!(await control('mute',false)).ok||!(await control('volume',100)).ok)throw Error('Dock mute smoke failed');
    await showWindow(false)
    const reopened:BrowserWindow|undefined=BrowserWindow.getAllWindows().find(w=>w.id!==oldId)
    if(!reopened||!(await reopened.webContents.executeJavaScript('window.pssa.getStatus().then(s=>s.database===\"ready\")')))throw Error('Background resume failed')
    if(!runtime.measurementState().active)throw Error('Measurement did not survive Background')
    const finished=runtime.measurementStop().recent.find(x=>x.id===measurement.id)
    if(!finished||finished.status!=='finished'||finished.samples<2||finished.ram.count<2)throw Error('Measurement report smoke failed')
    const logged=await reopened.webContents.executeJavaScript('window.pssa.rendererFault("error","Error: SECRET_SMOKE\\n at fn (C:/Private/index.js:22:4)").then(()=>window.pssa.crashState())')
    if(!Array.isArray(logged)||!logged.some((x:any)=>x.event==="renderer-error"&&x.frames?.includes("index.js:22:4"))||JSON.stringify(logged).includes('SECRET_SMOKE')||JSON.stringify(logged).includes('Private'))throw Error('Crash redaction smoke failed')
    app.quit()
  } else applyMode(runtime.state())
}

if(agentMode){
 const args=app.isPackaged?[]:[app.getAppPath()]
 const child=launchNodeAgent(directory,process.execPath,args,__dirname,false,app.getVersion())
 child.once('error',()=>app.exit(1));child.once('spawn',()=>{child.unref();app.exit(0)})
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  process.on('uncaughtExceptionMonitor',error=>crashes.write('uncaught-exception','',null,error.stack))
  process.on('unhandledRejection',error=>{crashes.write('unhandled-rejection','',null,error instanceof Error?error.stack:undefined);cleanup(true);app.exit(1)})
  app.on('render-process-gone',(_e,_contents,details)=>{if(details.reason!=='clean-exit')crashes.write('render-process-gone',details.reason,details.exitCode)})
  app.on('child-process-gone',(_e,details)=>{if(details.reason!=='clean-exit')crashes.write('child-process-gone',details.reason,details.exitCode)})
  try{const dumps=join(directory,'crash-dumps');mkdirSync(dumps,{recursive:true});app.setPath('crashDumps',dumps);crashReporter.start({uploadToServer:false,companyName:'Pan Szczesniak',productName:'PSSA'})}catch{crashes.write('crash-reporter-unavailable')}
  app.on('second-instance', (_event,argv) => {
    if(!cleaned&&!argv.includes('--pssa-background'))reveal()
  })
  app.on('window-all-closed', () => {if(!backgrounded)app.quit()})
  app.on('before-quit', () => {
    if (!cleaned && !smoke && db && window && !window.isDestroyed()) {
      try { writeWindowState(db, { bounds: window.getNormalBounds(), maximized: window.isMaximized() }) }
      catch { console.warn('PSSA: unable to persist window bounds') }
    }
    cleanup()
  })
  app.on('quit', () => {
    if (smoke) {
      try { rmSync(directory, { recursive: true, force: true }) } catch { /* temporary files only */ }
    }
  })
  app.whenReady().then(start).catch(fail)
}
