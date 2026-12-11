const ts = require(process.cwd() + '/node_modules/typescript');
const fs = require('fs'), cp = require('child_process'), path = require('path');
const base = '0ac02ed8cb3f90f6e1f6867f402632fd9dc350f9', mode = process.argv[2];
const tracked = new Set(cp.execFileSync('git', ['ls-tree','-r','--name-only',base], {encoding:'utf8'}).trim().split('\n'));
const changed = cp.execFileSync('git',['diff','--name-only',base,'--','*.ts','*.tsx'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
const overlays = new Map(mode === 'baseline' ? changed.filter(file => tracked.has(file)).map(file => [path.resolve(file),cp.execFileSync('git',['show',`${base}:${file}`],{encoding:'utf8'})]) : []);
const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile('tsconfig.json',ts.sys.readFile).config,ts.sys,process.cwd());
parsed.options.incremental = false;
const files = mode === 'baseline' ? parsed.fileNames.filter(file => tracked.has(path.relative(process.cwd(),file))) : parsed.fileNames;
const host = ts.createCompilerHost(parsed.options), read = host.readFile;
host.readFile = file => overlays.get(path.resolve(file)) ?? read(file);
const program = ts.createProgram(files,parsed.options,host);
const diagnostics = ts.getPreEmitDiagnostics(program).map(d => ({file:d.file ? path.relative(process.cwd(),d.file.fileName):'',code:d.code,start:d.start,message:ts.flattenDiagnosticMessageText(d.messageText,'\n')}));
fs.writeFileSync(`/tmp/mobile-answering-review-fixes/${mode}-diagnostics.json`,JSON.stringify({base,mode,diagnostics},null,2));
console.log(`${mode}: ${diagnostics.length} diagnostics; changed-file diagnostics: ${diagnostics.filter(d => changed.includes(d.file)).length}`);

process.exitCode = diagnostics.length ? 1 : 0;
