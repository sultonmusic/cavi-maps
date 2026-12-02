import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import {fileURLToPath} from 'node:url';
// Every build gets its own number: the page knows the one it was built with, version.json tells the newest (lib/update.ts).
const buildId=new Date().toISOString().replace(/\D/g,'').slice(0,14);
const versionFile={name:'cavi-version',generateBundle(this:{emitFile(file:{type:'asset';fileName:string;source:string}):void}){this.emitFile({type:'asset',fileName:'version.json',source:JSON.stringify({build:buildId})})}};
// ATLAS_BASE=/cavi-maps/ builds the copy served from GitHub Pages; Firebase keeps the root.
export default defineConfig({base:process.env.ATLAS_BASE||'/',plugins:[react(),versionFile],define:{__BUILD_ID__:JSON.stringify(buildId)},resolve:{alias:{'@':fileURLToPath(new URL('.',import.meta.url))}},css:{postcss:{plugins:[tailwindcss()]}},server:{host:'0.0.0.0',watch:{ignored:['**/public/**','**/dist/**']}},build:{outDir:'dist'}});
