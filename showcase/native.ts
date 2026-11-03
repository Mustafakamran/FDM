// Preview-only bridge, aliased only by vite.showcase.config.ts. It never ships
// in the desktop build and never connects to native APIs or cloud accounts.
const sampleFiles = [
  {id:'demo-camera-a',name:'01 Camera A',isDir:true,size:0,modTime:'2026-01-01T12:00:00Z',mimeType:'application/vnd.google-apps.folder',parentId:'root'},
  {id:'demo-camera-b',name:'02 Camera B',isDir:true,size:0,modTime:'2026-01-01T12:00:00Z',mimeType:'application/vnd.google-apps.folder',parentId:'root'},
  {id:'demo-audio',name:'03 Production audio',isDir:true,size:0,modTime:'2026-01-01T12:00:00Z',mimeType:'application/vnd.google-apps.folder',parentId:'root'},
  {id:'demo-mov',name:'Review cut.mov',isDir:false,size:845000000,modTime:'2026-01-01T12:00:00Z',mimeType:'video/quicktime',parentId:'root'},
  {id:'demo-pdf',name:'Project brief.pdf',isDir:false,size:1280000,modTime:'2026-01-01T12:00:00Z',mimeType:'application/pdf',parentId:'root'}
];
export async function invoke<T>(command:string,args?:Record<string,unknown>):Promise<T> {
 let result:unknown=null;
 if(command==='drive_list') result=sampleFiles;
 else if(command==='account_email') result='preview@example.invalid';
 else if(command==='rc_call') result=args?.endpoint==='core/version'?{version:'preview'}:{list:sampleFiles.map(f=>({ID:f.id,Name:f.name,Path:f.id,Size:f.size,IsDir:f.isDir,ModTime:f.modTime,MimeType:f.mimeType}))};
 else if(command.startsWith('list_')||command.startsWith('account_')) result=[];
 else if(command==='get_default_download_dir') result='/Volumes/Footage';
 else if(!command.startsWith('get_')) throw new Error('This is a read-only website preview. Download FDM for desktop actions.');
 return result as T;
}
const noop=async()=>{};
export const getCurrentWindow=()=>({isMaximized:async()=>false,onResized:async()=>()=>{},minimize:noop,toggleMaximize:noop,close:noop,show:noop,startDragging:noop});
export const listen=async()=>()=>{};
export const getVersion=async()=> '2.10.1';
export const open=async()=>null;
export const save=async()=>null;
export const check=async()=>null;
export const relaunch=noop;
export const enable=noop;
export const disable=noop;
export const isEnabled=async()=>false;
export const downloadDir=async()=>'/Preview';
