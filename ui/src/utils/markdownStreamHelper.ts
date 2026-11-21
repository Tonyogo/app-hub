export interface StreamingMarkdownPartition {
  stableBlocks: string[];
  activeBlock: string;
}

/**
 * Splits streaming markdown content into stable blocks (which are fully closed
 * and won't change as new tokens arrive) and the active trailing block.
 *
 * Runs in O(L) single pass over lines, safely preserving:
 * - Code fences (``` or ~~~) across internal blank lines
 * - Unclosed code fences inside activeBlock
 * - Outer fences of >= 4 backticks containing nested 3-backtick lines
 * - Blank lines (\n\n and \r\n\r\n) as natural block separators
 */
export function splitStableMarkdownBlocks(content: string): StreamingMarkdownPartition {
  if (!content) {
    return { stableBlocks: [], activeBlock: '' };
  }

  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  const blocks: string[] = [];
  let currentBlockLines: string[] = [];
  let insideFence = false;
  let fenceChar: '`' | '~' | null = null;
  let fenceLength = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    if (!insideFence) {
      const fenceMatch = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        insideFence = true;
        const fenceStr = fenceMatch[1]!;
        fenceChar = fenceStr[0] as '`' | '~';
        fenceLength = fenceStr.length;
        currentBlockLines.push(line);
      } else if (line.trim() === '') {
        if (currentBlockLines.length > 0) {
          blocks.push(currentBlockLines.join('\n'));
          currentBlockLines = [];
        }
      } else {
        currentBlockLines.push(line);
      }
    } else {
      currentBlockLines.push(line);
      const closeFenceRegex = new RegExp(
        `^[ ]{0,3}${fenceChar === '`' ? '`' : '~'}{${fenceLength},}[ ]*$`
      );
      if (closeFenceRegex.test(line)) {
        insideFence = false;
        fenceChar = null;
        fenceLength = 0;
      }
    }
  }

  if (currentBlockLines.length > 0) {
    blocks.push(currentBlockLines.join('\n'));
  } else if (!insideFence && lines.length > 0 && lines[lines.length - 1] === '') {
    if (blocks.length > 0) {
      blocks.push('');
    }
  }

  if (blocks.length <= 1) {
    return {
      stableBlocks: [],
      activeBlock: blocks[0] ?? '',
    };
  }

  return {
    stableBlocks: blocks.slice(0, -1),
    activeBlock: blocks[blocks.length - 1] ?? '',
  };
}
