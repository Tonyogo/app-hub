import { describe, it, expect } from 'vitest';
import {
  classifyAttachment,
  formatFileSize,
  extractBase64FromDataUrl,
  readFileAsAttachment,
} from '../ui/src/utils/fileAttachmentHelper';

describe('fileAttachmentHelper', () => {
  it('classifies images, PDFs, and code/text files correctly', () => {
    expect(classifyAttachment({ name: 'photo.png', type: 'image/png' })).toBe('image');
    expect(classifyAttachment({ name: 'photo.webp', type: 'image/webp' })).toBe('image');
    expect(classifyAttachment({ name: 'manual.pdf', type: 'application/pdf' })).toBe('document');
    expect(classifyAttachment({ name: 'manual.pdf', type: '' })).toBe('document');
    expect(classifyAttachment({ name: 'script.py', type: 'text/x-python' })).toBe('text');
    expect(classifyAttachment({ name: 'index.ts', type: '' })).toBe('text');
    expect(classifyAttachment({ name: 'config.json', type: 'application/json' })).toBe('text');
    expect(classifyAttachment({ name: 'styles.css', type: 'text/css' })).toBe('text');
  });

  it('formats byte sizes into readable human units', () => {
    expect(formatFileSize(500)).toBe('500 B');
    expect(formatFileSize(1024)).toBe('1.0 KB');
    expect(formatFileSize(2048 * 1024)).toBe('2.0 MB');
  });

  it('extracts pure base64 substring by stripping data URI prefix', () => {
    expect(extractBase64FromDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=');
    expect(extractBase64FromDataUrl('plain_base64_string')).toBe('plain_base64_string');
  });

  it('rejects files exceeding max size limit', async () => {
    const hugeFile = new File(['a'.repeat(20)], 'huge.png', { type: 'image/png' });
    Object.defineProperty(hugeFile, 'size', { value: 6 * 1024 * 1024 });

    await expect(readFileAsAttachment(hugeFile, 5 * 1024 * 1024)).rejects.toThrow(
      'File size exceeds 5MB limit'
    );
  });

  it('reads text and binary files correctly into PlaygroundAttachment objects', async () => {
    const textFile = new File(['print("hello")'], 'main.py', { type: 'text/x-python' });
    const textAtt = await readFileAsAttachment(textFile);
    expect(textAtt.name).toBe('main.py');
    expect(textAtt.category).toBe('text');
    expect(textAtt.textContent).toBe('print("hello")');

    const imageFile = new File(['fake-image-bytes'], 'test.png', { type: 'image/png' });
    const imgAtt = await readFileAsAttachment(imageFile);
    expect(imgAtt.name).toBe('test.png');
    expect(imgAtt.category).toBe('image');
    expect(imgAtt.base64Data).toBeDefined();
    expect(imgAtt.dataUrl).toContain('data:image/png;base64,');
  });
});
