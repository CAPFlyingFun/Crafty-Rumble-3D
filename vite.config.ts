import {defineConfig} from 'vite';
import {viteSingleFile} from 'vite-plugin-singlefile';
import {readFileSync} from 'node:fs';
// lead (v0.1.17): the loading splash in index.html shows the version before any game code runs —
// read it from src/version.ts (the one place it's kept) and write it into the page.
const VERSION=/VERSION\s*=\s*["']([^"']+)["']/.exec(readFileSync(new URL('./src/version.ts',import.meta.url),'utf8'))?.[1]??'';
const version={name:'cr-version',transformIndexHtml:(html:string)=>html.replace(/%CR_VERSION%/g,VERSION)};
export default defineConfig({base:'./',plugins:[version,viteSingleFile()],build:{target:'es2022',assetsInlineLimit:100000000}});
