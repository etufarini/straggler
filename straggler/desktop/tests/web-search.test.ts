import { describe, expect, test } from 'vitest';
import { citationPlugin, citedSources } from '../src/domain/citations';
import { sourceUrl } from '../src/domain/webSearch';
import type { WebSource } from '../src/domain/webSearch';

const sources: WebSource[] = [
  { n: 1, title: 'One', url: 'https://example.org/a', domain: 'example.org' },
];
describe('source rendering boundary', () => {
  test('unknown citation numbers stay text, including code and existing links', () => {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'A [1] B [99] C' },
            { type: 'inlineCode', value: '[1]' },
            {
              type: 'link',
              url: 'https://example.com',
              children: [{ type: 'text', value: '[1]' }],
            },
          ],
        },
      ],
    };
    citationPlugin(sources)()(tree);
    expect(tree.children[0].children).toEqual([
      { type: 'text', value: 'A ' },
      { type: 'link', url: '#straggler-source-1', children: [{ type: 'text', value: '1' }] },
      { type: 'text', value: ' B [99] C' },
      { type: 'inlineCode', value: '[1]' },
      { type: 'link', url: 'https://example.com', children: [{ type: 'text', value: '[1]' }] },
    ]);
  });
  test('grouped references preserve unknown groups and separate valid file and web markers', () => {
    const tree = { type: 'root', children: [{ type: 'text', value: '[A1, P1, 1] [A1, 99]' }] };
    citationPlugin(sources, [{ n: 1 }], [{ n: 1 }])()(tree);
    expect(tree.children).toEqual([
      ...['A1', 'P1', '1'].map((n, i) => ({
        type: 'link',
        url: '#straggler-source-' + n,
        children: [{ type: 'text', value: String(i + 1) }],
      })),
      { type: 'text', value: ' [A1, 99]' },
    ]);
  });
  test('numbers reflect first use across file and web sources, excluding links and code', () => {
    const refs = citedSources(
      '`[1]` [P1](https://example.org) [A8, 99] [A8, 1] [A8]',
      sources,
      [{ n: 1 }],
      [{ n: 8 }],
    );
    expect([...refs]).toEqual([
      ['A8', 1],
      ['1', 2],
    ]);
  });
  test('external links accept web URLs without credentials', () => {
    expect(sourceUrl('https://example.org/a')).toBe('https://example.org/a');
    for (const url of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,test',
      'https://user:secret@example.org',
    ])
      expect(sourceUrl(url)).toBeNull();
  });
});
