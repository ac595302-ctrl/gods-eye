import ts from 'typescript';
import path from 'node:path';
const config = ts.findConfigFile(process.cwd(), ts.sys.fileExists, 'tsconfig.json');
if (!config) throw Error('Project TypeScript configuration is missing.');
const read = ts.readConfigFile(config, ts.sys.readFile);
if (read.error) throw Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(config));
const program = ts.createProgram(parsed.fileNames, {...parsed.options, noEmit:true, noUnusedLocals:true, noUnusedParameters:true});
const unusedCodes = new Set([6133, 6138, 6192, 6196]);
const owners = ['/src/features/neural-map/', '/src/platform/memory/server/catalog/readCatalog.ts', '/src/platform/memory/server/worldMemoryRead', '/src/platform/memory/server/memoryProvenanceSql.ts'];
const problems = ts.getPreEmitDiagnostics(program).filter(item => item.file && unusedCodes.has(item.code) && owners.some(owner => item.file.fileName.replaceAll('\\', '/').includes(owner)));
if (problems.length) {
  process.stderr.write(ts.formatDiagnosticsWithColorAndContext(problems, {getCurrentDirectory:ts.sys.getCurrentDirectory,getCanonicalFileName:file=>file,getNewLine:()=>ts.sys.newLine}));
  process.exitCode = 1;
} else console.log('Neural Map and graph-read owners: no unused local declarations, parameters or imports. Exported compatibility APIs are reviewed separately; this does not claim whole-app reachability.');
