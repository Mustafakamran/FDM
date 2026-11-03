import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
export default defineConfig({
 root:resolve('showcase'),base:'./',plugins:[{name:'showcase-local-fonts',enforce:'pre',transform(code,id){if(id.endsWith('/src/index.css'))return code.replace(/@import url\([^\n]+\);/g,'');}},react()],
 resolve:{alias:[{find:/^@tauri-apps\/.*/,replacement:resolve('showcase/native.ts')}]},
 build:{outDir:resolve('showcase-dist'),emptyOutDir:true},
 server:{port:1422,strictPort:true}
});
