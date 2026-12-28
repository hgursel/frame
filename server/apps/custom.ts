import { Worker } from 'node:worker_threads';
import { defaults, type Layout, type Tables, type Scope } from '../../shared/apps.js';
import { fail } from './data.js';

// Validate with the same interpreter as the browser, off the request thread.
// Send only the public presentation and cached values, never the source definitions.
const dev = import.meta.url.endsWith('.ts');
const entry = new URL('../../shared/app-runtime.' + (dev ? 'ts' : 'js'), import.meta.url).href;
const bootstrap = `
import { workerData, parentPort } from 'node:worker_threads';
${dev ? `import {tsImport} from "${import.meta.resolve('tsx/esm/api')}";` : ''}
const {renderProgram}=await ${dev ? `tsImport("${entry}", "${import.meta.url}")` : `import("${entry}")`};
try{
  const {text}=await renderProgram(workerData);
  parentPort.postMessage({text});
}catch(e){
  parentPort.postMessage({error:e instanceof Error?e.message.slice(0,200):'Invalid custom app.'});
}`;
let active = 0;
export async function renderText(layout: Layout, tables: Tables, scope: Scope = defaults(layout)) {
  if (!layout.program) throw fail('Missing app program.');
  if (active >= 4) throw fail('App rendering is busy. Please retry.', 429);
  active++;
  try {
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(bootstrap)), {
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 192 },
      workerData: { program: layout.program, tables, scope, event: { type: 'render' } },
    });
    try {
      return await new Promise<string>((resolve, reject) => {
        const stop = () => reject(fail('The app exceeded its rendering limits.', 422));
        const timer = setTimeout(stop, 6000);
        worker.once('exit', () => {
          clearTimeout(timer);
          stop();
        });
        worker.once('error', stop);
        worker.once('message', ({ text, error }) =>
          error ? reject(fail(error, 422)) : resolve(text),
        );
      });
    } finally {
      await worker.terminate();
    }
  } finally {
    active--;
  }
}
