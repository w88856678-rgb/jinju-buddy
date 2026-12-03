// Keep the public viewer usable after one HTML response. Large animation sheets and the QR decoder stay separate.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const docs = join(root, 'docs');
const read = name => readFile(join(docs,name), 'utf8');
const [template, feed, base, stage, audience, poster, output] = await Promise.all([
  readFile(new URL('./audience-shell.html', import.meta.url),'utf8'), read('audience-connect.js'),
  read('live/base.css'), read('live/stage.css'), read('audience.css'),
  readFile(join(docs,'live/assets/buddy-play-hd-poster.webp')),
  build({
    entryPoints:[join(docs,'audience.js')], bundle:true, write:false, format:'esm',
    target:'es2022', minify:true, legalComments:'none',
    plugins:[{name:'public-assets',setup(plugin) {
      plugin.onResolve({filter:/^\.\/.*\.js\?v=/}, args=>({path:resolve(args.resolveDir,args.path.split('?')[0])}));
      plugin.onResolve({filter:/^\.\/jsqr\.js$/}, ()=>({path:'./live/jsqr.js',external:true}));
      plugin.onResolve({filter:/^\.\/audience-connect\.js$/}, ()=>({path:'./audience-connect.js',external:true}));
    }}],
  }),
]);
const posterVar = ':root{--buddy-poster:url("data:image/webp;base64,'+poster.toString('base64')+'")}';
const css = base.replace("url('./assets/buddy-play-hd-poster.webp?v=native-matte-1')",'var(--buddy-poster)')
  .replaceAll("url('./assets/","url('./live/assets/")+'\n'+stage+'\n'+audience+'\n'+posterVar;
const html=template.replace('/* EARLY_FEED */',()=>feed)
  .replace('/* STAGE_CSS */',()=>css)
  .replace('/* AUDIENCE_RENDERER */',()=>output.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
await writeFile(join(docs,'audience.html'), html);
