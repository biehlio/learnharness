const fs = require('node:fs');
const path = require('node:path');
const { build } = require(process.cwd() + '/node_modules/esbuild');
const projectRequire = require('node:module').createRequire(path.resolve('package.json'));
const tailwindRequire = require('node:module').createRequire(projectRequire.resolve('@tailwindcss/postcss'));
const { compile } = tailwindRequire('@tailwindcss/node');
(async () => {
 const result = await build({ stdin: { contents: `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QuestionDock} from './components/question-dock';
import {InteractionLayersProvider} from './components/interaction-layers';
const input={question:'Predict the result',type:'predict',options:[{label:'Yes',value:'yes'},{label:'No',value:'no'}],correctAnswer:'yes',explanation:'Yes is correct.'};
window.answers=[];
function Fixture(){const [id,setId]=useState(1); return <InteractionLayersProvider><button id="new-question" onClick={()=>setId(x=>x+1)}>New question</button><div style={{position:'fixed',bottom:16,left:8,right:8,maxWidth:700,margin:'auto',background:'var(--card)'}}><QuestionDock key={id} toolName="quiz" toolCallId={'confidence-'+id} input={input} expanded onExpand={()=>{}} onSubmit={answer=>window.answers.push(answer)} dictationClaim={false}/></div></InteractionLayersProvider>}
createRoot(document.getElementById('root')).render(<Fixture/>);
`, resolveDir: process.cwd(), loader: 'tsx' }, plugins: [{name:'unused-node-crypto', setup(build) { build.onResolve({filter:/^node:crypto$/}, () => ({path:'node:crypto',external:true,sideEffects:false})); }}], bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic', write: false, define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' }, logLevel: 'silent' });
 fs.writeFileSync('/tmp/mobile-answering-58/browser.js', result.outputFiles[0].text);
 const compiler = await compile(fs.readFileSync('app/globals.css','utf8'), {base:path.resolve('app'),onDependency:()=>{}});
 const candidates = new Set();
 for(const file of ['components/confidence-submit.tsx','components/question-dock.tsx','components/ui/button.tsx','components/question-choices.tsx','components/ai-elements/carousel.tsx']) {
  if(fs.existsSync(file)) for(const word of fs.readFileSync(file,'utf8').split(/[\s"'`]+/)) candidates.add(word);
 }
 const css=compiler.build([...candidates]);
 fs.writeFileSync('/tmp/mobile-answering-58/browser.html', '<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id="root"></div><script src="browser.js"></script></body></html>');
 console.log('Bundled real QuestionDock + providers and production CSS; file://, no server.');
})().catch(e=>{console.error(e);process.exitCode=1;});
