import { renderProgram, type RenderInput } from '../../shared/app-runtime.js';
let project: Pick<RenderInput, 'tables' | 'program'>;
self.onmessage = async ({ data }: MessageEvent<RenderInput>) => {
  if (data.program) project = { tables: data.tables, program: data.program };
  try {
    self.postMessage(await renderProgram({ ...project, event: data.event, scope: data.scope }));
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message.slice(0, 200) : 'Unable to render the app.',
    });
  }
};
