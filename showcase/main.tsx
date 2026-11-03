import {createRoot} from 'react-dom/client';
import {AppShell} from '../src/components/AppShell';
import {useApp} from '../src/store/app';
import {useTransfers} from '../src/store/transfers';
import {useHistory} from '../src/store/history';
import {useStorage} from '../src/store/storage';
import {useAccountMeta} from '../src/store/account-meta';
import '@fontsource/jetbrains-mono/latin-400.css';
import '../src/index.css';
import './preview.css';

const GB=1024**3;
useApp.setState({accountsLoaded:true,accounts:[{id:'drive_demo',provider:'drive',label:'production'},{id:'dropbox_demo',provider:'dropbox',label:'post_production'}],view:{kind:'transfers',filter:'all'}});
useStorage.setState({byAccount:{drive_demo:{used:0,total:0},dropbox_demo:{used:0,total:0}}});
useAccountMeta.setState({byId:{drive_demo:{label:'Production · Demo',email:'preview@example.invalid'},dropbox_demo:{label:'Post-production · Demo',email:'preview@example.invalid'}}});
useTransfers.setState({jobs:[],uploads:[],inflight:[],speedHistory:{},queue:[
 {id:'demo-q1',accountId:'drive_demo',item:{path:'Camera A/Scene 01.mov',name:'Scene 01.mov',isDir:false,size:4.8*GB},dest:'/Volumes/Footage/Project',lane:'primary',paused:true,resumedBytes:2.4*GB},
 {id:'demo-q2',accountId:'dropbox_demo',item:{path:'Audio/Production sound.wav',name:'Production sound.wav',isDir:false,size:.8*GB},dest:'/Volumes/Footage/Project',lane:'primary',paused:true,resumedBytes:.2*GB}
]});
useHistory.setState({items:[{id:'demo-history',jobId:1001,name:'Reference assets.zip',accountId:'dropbox_demo',dest:'/Volumes/Footage/Project',size:.45*GB,status:'success',at:1767268800000}]});
function setView(view:string) {
 useApp.getState().setView(view==='browse'?{kind:'browse',accountId:'drive_demo',section:'all',path:'root'}:{kind:'transfers',filter:'all'});
}
setView(location.hash.slice(1));
window.addEventListener('message',event=>{if(event.source===window.parent&&event.data?.type==='fdm-preview'&&['browse','transfers'].includes(event.data.view))setView(event.data.view);});
// The rendered UI is the real app, with explicit demo state. Native actions,
// credential fields and controls are inert; the parent chooses the view.
createRoot(document.getElementById('root')!).render(<div className="actual-app-preview" inert><AppShell/></div>);

requestAnimationFrame(()=>requestAnimationFrame(()=>window.parent.postMessage({type:'fdm-preview-ready'},'*')));
