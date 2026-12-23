import { z } from 'zod';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Knowledge } from '../knowledge.js';
import { openArtifact } from '../security.js';
import { sandboxExec, type Sandbox } from '../sandbox.js';

const limit = 10 * 1024 * 1024;
const supported = /\.(csv|txt|md|pdf|docx)$/i;
export class BrowserFiles {
  constructor(
    readonly knowledge: Knowledge,
    readonly id: string,
    readonly attached: Set<string>,
  ) {}
  private get chat() {
    return this.knowledge.store.conversation(this.id)!;
  }
  private get files() {
    return this.knowledge.forConversation(this.id);
  }
  private get outputs() {
    return this.knowledge.store.artifacts(this.chat);
  }
  async list() {
    const sources = this.files
      .list(this.chat.projectId)
      .map((d) => ({ id: d.id, name: d.name, upload: this.attached.has(d.id), project: false }));
    // The + menu can also explicitly attach an existing project file. Never
    // offer the rest of the knowledge catalog as website upload candidates.
    if (this.attached.size) {
      for (const d of this.knowledge.list(this.chat.projectId)) {
        if (d.kind === 'upload' && this.attached.has(d.id))
          sources.push({ id: d.id, name: d.name, upload: true, project: true });
      }
    }
    const outputs = (await readdir(this.outputs, { withFileTypes: true }))
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => ({ id: 'output:' + e.name, name: e.name, upload: true, project: false }));
    return [...sources, ...outputs];
  }
  async upload(id: string) {
    const doc = (await this.list()).find((x) => x.id === id && x.upload);
    if (!doc)
      throw new Error('Choose an output or a file explicitly attached in this conversation.');
    const store = doc.project ? this.knowledge : this.files;
    const source = id.startsWith('output:') ? undefined : store.get(this.chat.projectId, id);
    const { file, size } = source
      ? await openArtifact(await store.checkedDirectory(source), 'source' + source.extension)
      : await openArtifact(this.outputs, doc.name);
    try {
      if (!size || size > limit) throw new Error('Choose a nonempty file up to 10 MiB.');
      const bytes = await file.readFile();
      if (bytes.length !== size) throw new Error('File changed. Prepare a new upload.');
      return { name: doc.name, size, data: bytes.toString('base64') };
    } finally {
      await file.close();
    }
  }
  async import(name: string, data: string) {
    if (!supported.test(name)) throw new Error('Use a CSV, PDF, DOCX, TXT or Markdown link.');
    const bytes = Buffer.from(z.base64().parse(data), 'base64');
    const files = this.files;
    const project = this.chat.projectId;
    const doc = await files.write(project, () => files.add(project, name, bytes));
    return {
      id: doc.id,
      name: doc.name,
      text: (await files.read(project, doc.id)).text.slice(0, 4000),
    };
  }
}

// Bind only the requested chat sources. Network and the general shell tool stay unavailable.
export async function analyzeBrowserFiles(
  knowledge: Knowledge,
  id: string,
  args: unknown,
  config: Sandbox,
  signal: AbortSignal,
) {
  const { code, ids } = z
    .object({ code: z.string().min(1).max(16000), ids: z.array(z.uuid()).max(10) })
    .strict()
    .parse(args);
  const files = knowledge.forConversation(id);
  const chat = knowledge.store.conversation(id)!;
  const locations = [];
  for (const key of ids) {
    const doc = files.get(chat.projectId, key);
    locations.push(path.join(await files.checkedDirectory(doc), 'source' + doc.extension));
  }
  const python = config.pythonPath || '/usr/bin/python3';
  const readonly = [
    ...locations,
    ...(config.pythonPath ? [path.dirname(path.dirname(config.pythonPath))] : []),
  ];
  return sandboxExec(
    { ...config, readonly, offline: true },
    [
      python,
      '-I',
      '-c',
      'import sys,json\ninputs=json.loads(sys.argv[1])\n' + code,
      JSON.stringify(locations),
    ],
    signal,
    90,
  );
}
