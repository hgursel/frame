import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { filtered, type Scope, type Tables } from './apps.js';

export type AppEvent = {
  type: 'render' | 'click' | 'change' | 'input';
  action?: string;
  value?: string;
  checked?: boolean;
};
export type RenderInput = { program: string; tables: Tables; scope: Scope; event: AppEvent };
export type ElementTree =
  string | { tag: string; attrs: [string, string][]; children: ElementTree[]; svg: boolean };
export type RenderResult = { tree: ElementTree[]; state: string; text: string };
const engine = newQuickJSWASMModuleFromVariant(variant);

// Build inert elements individually. Never insert generated HTML in the host or hand it
// back to a browser parser. No scripts, browsing contexts, links, forms or resource URLs.
const tags = new Set(
  'style main article section header footer nav aside div span p h1 h2 h3 h4 h5 h6 blockquote ol ul li dl dt dd b i u s em strong mark small sup sub pre code kbd samp abbr time address br hr figure figcaption details summary label button input select optgroup option textarea fieldset legend output progress meter table caption colgroup col thead tbody tfoot tr td th'.split(
    ' ',
  ),
);
const vectors = new Set(
  'svg g defs linearGradient radialGradient stop clipPath mask pattern rect circle ellipse line polyline polygon path text tspan title desc'.split(
    ' ',
  ),
);
const attrs = new Set(
  'class id title style role lang dir hidden tabindex name type value placeholder min max step minlength maxlength rows cols selected checked disabled readonly required multiple open for label low high optimum colspan rowspan scope span width height viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry dx dy d points transform fill stroke opacity stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-opacity fill-opacity fill-rule clip-path clip-rule mask offset stop-color stop-opacity text-anchor dominant-baseline font-family font-size font-weight gradientUnits gradientTransform patternUnits'.split(
    ' ',
  ),
);
const inputs = new Set(
  'text number range checkbox radio color date time datetime-local month week search'.split(' '),
);
function markup(html: string) {
  if (!html.trim() || html.length > 750000)
    throw new Error('Return a non-empty HTML string under 750,000 characters.');
  let count = 0;
  const lines: string[] = [];
  function walk(
    nodes: DefaultTreeAdapterMap['childNode'][],
    depth: number,
    css = false,
  ): ElementTree[] {
    if (depth > 50) throw new Error('App markup is too deeply nested.');
    const tree: ElementTree[] = [];
    for (const node of nodes) {
      if (++count > 15000) throw new Error('Too many elements. Paginate long lists.');
      if (node.nodeName === '#text' && 'value' in node) {
        tree.push(node.value);
        if (!css) lines.push(node.value.replace(/\s+/g, ' '));
      } else if ('tagName' in node) {
        const tag = node.tagName;
        const svg = node.namespaceURI === 'http://www.w3.org/2000/svg';
        if (!(svg ? vectors : tags).has(tag))
          throw new Error('Unsupported element <' + tag + '> in the app.');
        const clean: [string, string][] = [];
        for (const a of node.attrs) {
          if (a.namespace || !(attrs.has(a.name) || /^(aria|data)-[a-z0-9-]+$/.test(a.name)))
            throw new Error(
              'Unsupported app attribute ' + a.name + '. Use data-action for interactions.',
            );
          if (tag === 'input' && a.name === 'type' && !inputs.has(a.value))
            throw new Error('Unsupported input type.');
          clean.push([a.name, a.value]);
        }
        const block =
          /^(p|h[1-6]|div|article|section|li|tr|br|hr|header|footer|blockquote|figure|pre|summary)$/.test(
            tag,
          );
        if (block) lines.push('\n');
        tree.push({
          tag,
          attrs: clean,
          children: walk(node.childNodes, depth + 1, tag === 'style'),
          svg,
        });
        if (block) lines.push('\n');
        else if (tag !== 'style') lines.push(' ');
      }
    }
    return tree;
  }
  const tree = walk(parseFragment(html).childNodes, 0);
  if (!tree.some((n) => (typeof n === 'string' ? n.trim() : n.tag !== 'style')))
    throw new Error('App has no visible content.');
  const text = lines
    .join('')
    .split('\n')
    .map((s) => s.trim().replace(/ +/g, ' '))
    .filter(Boolean)
    .join('\n');
  return { tree, text };
}

// A fresh interpreter per render. Only JSON crosses the boundary. In particular,
// no DOM, network, file, process or Frame capability is bound into this context.
export async function renderProgram({
  program,
  tables,
  scope,
  event,
}: RenderInput): Promise<RenderResult> {
  const q = await engine;
  const vm = q.newContext();
  const limit = Date.now() + 1200;
  vm.runtime.setMemoryLimit(96 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => Date.now() > limit);
  try {
    const state = JSON.parse(scope.state ?? '{}');
    if (!state || typeof state !== 'object' || Array.isArray(state))
      throw new Error('Invalid app state.');
    const { filters, search } = scope;
    const input = vm.newString(
      JSON.stringify({
        tables,
        state,
        event,
        filters,
        search,
        data: search || Object.keys(filters).length ? filtered(tables, scope) : null,
      }),
    );
    vm.setProp(vm.global, 'inputJSON', input);
    input.dispose();
    const source = `"use strict";
    (()=>{
      const {tables,state,event,filters,search,data}=JSON.parse(inputJSON);
      const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
      const html=(function(data,tables,state,event,escape,filters,search){
${program}
      })(data??tables,tables,state,event,escape,filters,search);
      return JSON.stringify({html,state:JSON.stringify(state)});
    })()`;
    const answer = vm.evalCode(source, 'app.js', { type: 'global' });
    if (answer.error) {
      answer.error.dispose();
      throw new Error(
        'App code failed to run. Check the JavaScript, data fields and execution limits.',
      );
    }
    let json: string;
    try {
      if (vm.typeof(answer.value) !== 'string') throw new Error('Invalid app result.');
      json = vm.getString(answer.value);
    } finally {
      answer.value.dispose();
    }
    const result = JSON.parse(json);
    if (
      typeof result.html !== 'string' ||
      typeof result.state !== 'string' ||
      result.state.length > 32000
    )
      throw new Error('Return HTML and keep app state below 32,000 characters.');
    const next = JSON.parse(result.state);
    if (!next || typeof next !== 'object' || Array.isArray(next))
      throw new Error('Invalid app state.');
    return { ...markup(result.html), state: result.state };
  } finally {
    vm.dispose();
  }
}
