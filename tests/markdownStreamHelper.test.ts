import { describe, it, expect } from 'vitest';
import { splitStableMarkdownBlocks } from '../ui/src/utils/markdownStreamHelper';

describe('markdownStreamHelper - splitStableMarkdownBlocks', () => {
  it('returns empty arrays and string for empty content', () => {
    expect(splitStableMarkdownBlocks('')).toEqual({
      stableBlocks: [],
      activeBlock: '',
    });
  });

  it('treats a single paragraph without blank lines as an active block', () => {
    expect(splitStableMarkdownBlocks('Hello world')).toEqual({
      stableBlocks: [],
      activeBlock: 'Hello world',
    });
  });

  it('splits multiple paragraphs separated by blank lines into stable and active blocks', () => {
    // \n\n
    expect(splitStableMarkdownBlocks('First paragraph\n\nSecond paragraph')).toEqual({
      stableBlocks: ['First paragraph'],
      activeBlock: 'Second paragraph',
    });

    // \r\n\r\n
    expect(
      splitStableMarkdownBlocks('First paragraph\r\n\r\nSecond paragraph\r\n\r\nThird paragraph')
    ).toEqual({
      stableBlocks: ['First paragraph', 'Second paragraph'],
      activeBlock: 'Third paragraph',
    });
  });

  it('moves completed paragraph to stableBlocks on trailing blank line with empty activeBlock', () => {
    expect(splitStableMarkdownBlocks('Para 1\n\n')).toEqual({
      stableBlocks: ['Para 1'],
      activeBlock: '',
    });
    expect(splitStableMarkdownBlocks('Para 1\r\n\r\n')).toEqual({
      stableBlocks: ['Para 1'],
      activeBlock: '',
    });
  });

  it('keeps fenced code block with internal blank lines intact in a single block', () => {
    const code = '```ts\nconst a = 1;\n\nconst b = 2;\n```';
    expect(splitStableMarkdownBlocks(code)).toEqual({
      stableBlocks: [],
      activeBlock: code,
    });

    expect(splitStableMarkdownBlocks(`${code}\n\nNext para`)).toEqual({
      stableBlocks: [code],
      activeBlock: 'Next para',
    });
  });

  it('places intro paragraph in stableBlocks and keeps unclosed fenced code block in activeBlock', () => {
    const content = 'Intro\n\n```py\ndef f():\n\n    return 1';
    expect(splitStableMarkdownBlocks(content)).toEqual({
      stableBlocks: ['Intro'],
      activeBlock: '```py\ndef f():\n\n    return 1',
    });
  });

  it('handles 4-backtick outer fences with 3-backtick inner lines and tilde fences symmetrically', () => {
    const nestedBackticks = '````md\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n````';
    expect(splitStableMarkdownBlocks(`${nestedBackticks}\n\nFinal block`)).toEqual({
      stableBlocks: [nestedBackticks],
      activeBlock: 'Final block',
    });

    const tildeFence = '~~~sh\necho "hi"\n\necho "bye"\n~~~';
    expect(splitStableMarkdownBlocks(`${tildeFence}\n\nAfter tildes`)).toEqual({
      stableBlocks: [tildeFence],
      activeBlock: 'After tildes',
    });
  });

  it('moves GFM table followed by blank line into stableBlocks', () => {
    const table = '| Name | Role |\n| --- | --- |\n| Alice | Architect |\n| Bob | Coder |';
    expect(splitStableMarkdownBlocks(`${table}\n\nSummary text`)).toEqual({
      stableBlocks: [table],
      activeBlock: 'Summary text',
    });
  });
});
