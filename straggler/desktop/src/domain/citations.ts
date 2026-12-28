import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { PluggableList } from 'unified';
import { remarkLatexDelimiters } from './markdownMath';
import type { WebSource } from './webSearch';

export const markdownPlugins: PluggableList = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: false }],
  remarkLatexDelimiters,
];
const parser = unified().use(remarkParse).use(markdownPlugins).freeze();

// Use the same Markdown rules as the rendered answer, including links, code and math.
export function citedSources(
  content: string,
  sources: WebSource[],
  projects: { n: number }[],
  attachments: { n: number }[],
) {
  const cited = new Map<string, number>();
  if (content.includes('[') && (sources.length || projects.length || attachments.length)) {
    const tree = parser.runSync(parser.parse(content));
    citationPlugin(sources, projects, attachments, cited)()(tree);
  }
  return cited;
}

// Models may group several source markers in one pair of brackets.
function* citationGroups(text: string) {
  for (const match of text.matchAll(/\[([PA]?\d+(?:\s*,\s*[PA]?\d+)*)\](?!\()/g)) {
    yield {
      index: match.index,
      end: match.index + match[0].length,
      markers: match[1].split(/\s*,\s*/),
    };
  }
}
interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
}
export function citationPlugin(
  sources: WebSource[],
  projectSources: { n: number }[] = [],
  attachmentSources: { n: number }[] = [],
  result?: Map<string, number>,
) {
  const numbers = new Set(sources.map((source) => String(source.n)));
  for (const source of projectSources) numbers.add(`P${source.n}`);
  for (const source of attachmentSources) numbers.add(`A${source.n}`);
  return () => (tree: MarkdownNode) => {
    const cited = result ?? new Map<string, number>();
    function visit(node: MarkdownNode) {
      if (
        ['link', 'linkReference', 'code', 'inlineCode', 'image', 'imageReference'].includes(
          node.type,
        ) ||
        !node.children
      )
        return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== 'text' || !child.value) {
          visit(child);
          return [child];
        }
        const parts: MarkdownNode[] = [];
        let offset = 0;
        for (const { index, end, markers } of citationGroups(child.value)) {
          if (markers.some((n) => !numbers.has(n))) continue;
          if (index > offset) parts.push({ type: 'text', value: child.value.slice(offset, index) });
          for (const n of markers) {
            if (!cited.has(n)) cited.set(n, cited.size + 1);
            parts.push({
              type: 'link',
              url: '#straggler-source-' + n,
              children: [{ type: 'text', value: String(cited.get(n)) }],
            });
          }
          offset = end;
        }
        if (!parts.length) return [child];
        if (offset < child.value.length)
          parts.push({ type: 'text', value: child.value.slice(offset) });
        return parts;
      });
    }
    visit(tree);
  };
}
