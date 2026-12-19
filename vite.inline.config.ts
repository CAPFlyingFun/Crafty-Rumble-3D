import {defineConfig} from 'vite';
import {viteSingleFile} from 'vite-plugin-singlefile';
export default defineConfig({base:'./',publicDir:false,plugins:[viteSingleFile()],build:{modulePreload:false,outDir:'dist-inline',target:'es2022',assetsInlineLimit:100000000,rollupOptions:{external:['@dimforge/rapier3d-compat'],output:{paths:{'@dimforge/rapier3d-compat':'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.21.0/dist/rapier.mjs'}}}}});
