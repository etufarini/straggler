import type { WebSource } from './webSearch';

// Models may group several source markers in one pair of brackets.
export function* citationGroups(text: string) {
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
) {
  const numbers = new Set(sources.map((source) => String(source.n)));
  for (const source of projectSources) numbers.add(`P${source.n}`);
  for (const source of attachmentSources) numbers.add(`A${source.n}`);
  return () => (tree: MarkdownNode) => {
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
            parts.push({
              type: 'link',
              url: '#straggler-source-' + n,
              children: [{ type: 'text', value: n }],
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
