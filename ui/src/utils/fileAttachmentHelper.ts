export interface PlaygroundAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
  category: 'image' | 'document' | 'text';
  dataUrl?: string;
  base64Data?: string;
  textContent?: string;
}

export const MAX_ATTACHMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

const TEXT_FILE_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.py',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.html',
  '.css',
  '.yaml',
  '.yml',
  '.sh',
  '.bash',
  '.zsh',
  '.sql',
  '.xml',
  '.env',
  '.log',
  '.toml',
  '.rs',
  '.go',
  '.java',
  '.c',
  '.cpp',
  '.h',
]);

export function classifyAttachment(file: {
  name: string;
  type: string;
}): 'image' | 'document' | 'text' {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'document';

  const extMatch = name.match(/\.[a-z0-9_-]+$/);
  if (extMatch && TEXT_FILE_EXTENSIONS.has(extMatch[0])) return 'text';
  if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml') {
    return 'text';
  }

  // Default fallback for unknown files
  return 'document';
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function extractBase64FromDataUrl(dataUrl: string): string {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex !== -1) {
    return dataUrl.slice(commaIndex + 1);
  }
  return dataUrl;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
  }
  return btoa(binary);
}

export async function readFileAsAttachment(
  file: File,
  maxSizeBytes: number = MAX_ATTACHMENT_SIZE_BYTES
): Promise<PlaygroundAttachment> {
  if (file.size > maxSizeBytes) {
    throw new Error('File size exceeds 5MB limit');
  }

  const category = classifyAttachment(file);
  const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const mimeType = file.type || (category === 'document' ? 'application/pdf' : 'text/plain');

  if (category === 'text') {
    const textContent = await file.text();
    return {
      id,
      name: file.name,
      size: file.size,
      type: mimeType,
      category: 'text',
      textContent,
    };
  }

  const buffer = await file.arrayBuffer();
  const base64Data = arrayBufferToBase64(buffer);
  const dataUrl = `data:${mimeType};base64,${base64Data}`;

  return {
    id,
    name: file.name,
    size: file.size,
    type: mimeType,
    category,
    dataUrl,
    base64Data,
  };
}
