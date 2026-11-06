# AI Playground Multimodal Resources (Images, PDFs, Code/Text) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable the AI Chat Workbench (`PlaygroundView`) to support multimodal attachments (images, PDF documents, and code/text files) via file picker, clipboard paste, and drag-and-drop, correctly mapped to both Google Gemini (`inlineData`) and Anthropic Claude (`image`/`document` blocks) gateway protocols.

**Architecture:** Create `ui/src/utils/fileAttachmentHelper.ts` to classify files, enforce a 5MB size limit, and read files into structured `PlaygroundAttachment` objects. Extend `ui/src/utils/playgroundChatHelper.ts` to serialize attachments into Gemini (`inlineData`/`parts`) and Claude (`image`/`document` content blocks) request bodies, and handle `localStorage` quota safely. Update `ui/src/components/PlaygroundView.tsx` with a staging preview bar, paperclip upload button, paste/drag-and-drop handlers, message bubble attachment rendering, and click-to-zoom image lightbox.

**Tech Stack:** TypeScript, React 18, Tailwind CSS, Lucide React icons, Vitest.

**Spec:** Approved in-chat design (Option A: Full multimodal support for images, PDF documents, and code/text files).

## Global Constraints

- **Single File Size Limit**: Strictly 5MB (`5 * 1024 * 1024` bytes); exceeding files must be rejected with an internationalized toast or error notification.
- **Protocol Fidelity**:
  - Google Gemini (`/v1beta`): Images (`image/*`) and PDFs (`application/pdf`) are formatted as `{ inlineData: { mimeType, data: base64Data } }`. Code/text files are injected as text parts with file name and markdown code block delimiters.
  - Anthropic Claude (`/v1/messages`): User message content is converted into an array of content blocks (`{ type: 'image', source: { type: 'base64', media_type, data } }`, `{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }`, and `{ type: 'text', text }`). Turns without attachments remain simple `content: string`.
- **Local Storage Quota Resilience**: In `savePlaygroundSessionsToStorage`, catch `QuotaExceededError` or strip redundant `base64Data`/`dataUrl` from historical turns so saving conversation history never crashes or fails silently.
- **TypeScript Strictness**: Zero `any` in new functions, types, or component props.

## Review Focus

1. **Paste & Drag-and-Drop Image Ingestion**: Pasting a screenshot directly into the textarea (`onPaste`) or dragging images into the chat container (`onDrop`) must stage the file in `stagedAttachments` with thumbnail preview.
2. **Text-Empty Submission With Attachments**: Submitting when the textarea has no text but has attachments (`stagedAttachments.length > 0`) must be valid, enabled, and construct a valid request for both Gemini and Claude without empty-content validation errors.
3. **Derived Chat Session Title**: When the first user turn has only attachments and no text, `deriveSessionTitleFromTurns` must generate a clean title like `[图片] 附件名` or `[文档] 附件名` instead of an empty string or generic fallback.
4. **Base64 Header Trimming**: `base64Data` passed to the API must be pure base64 characters without the `data:...;base64,` prefix; `dataUrl` is preserved for `<img>` preview tags.
5. **Image Lightbox Modal**: Clicking an image attachment in either the staging bar or a sent message turn must open a high-resolution lightbox modal dismissable via `Esc`, click-outside, or the `✕` button.

---

### Task 1: Create `fileAttachmentHelper.ts` and Unit Tests

**Files:**
- Create: `ui/src/utils/fileAttachmentHelper.ts`
- Create: `tests/fileAttachmentHelper.test.ts`

**Interfaces:**
- Produces (in `ui/src/utils/fileAttachmentHelper.ts`):
  - `export interface PlaygroundAttachment { id: string; name: string; size: number; type: string; category: 'image' | 'document' | 'text'; dataUrl?: string; base64Data?: string; textContent?: string; }`
  - `export function classifyAttachment(file: { name: string; type: string }): 'image' | 'document' | 'text'`
  - `export function formatFileSize(bytes: number): string`
  - `export function extractBase64FromDataUrl(dataUrl: string): string`
  - `export function readFileAsAttachment(file: File, maxSizeBytes?: number): Promise<PlaygroundAttachment>`

- [x] **Step 1: Write the failing tests in `tests/fileAttachmentHelper.test.ts`**

```typescript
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
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/fileAttachmentHelper.test.ts`
Expected: FAIL ("Cannot find module '../ui/src/utils/fileAttachmentHelper'")

- [x] **Step 3: Implement `ui/src/utils/fileAttachmentHelper.ts`**

```typescript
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

export function classifyAttachment(file: { name: string; type: string }): 'image' | 'document' | 'text' {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'document';

  const extMatch = name.match(/\.[a-z0-9_-]+$/);
  if (extMatch && TEXT_FILE_EXTENSIONS.has(extMatch[0])) return 'text';
  if (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml') return 'text';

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

export function readFileAsAttachment(
  file: File,
  maxSizeBytes: number = MAX_ATTACHMENT_SIZE_BYTES
): Promise<PlaygroundAttachment> {
  return new Promise((resolve, reject) => {
    if (file.size > maxSizeBytes) {
      reject(new Error(`File size exceeds 5MB limit`));
      return;
    }

    const category = classifyAttachment(file);
    const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const mimeType = file.type || (category === 'document' ? 'application/pdf' : 'text/plain');

    if (category === 'text') {
      const reader = new FileReader();
      reader.onload = () => {
        resolve({
          id,
          name: file.name,
          size: file.size,
          type: mimeType,
          category: 'text',
          textContent: String(reader.result || ''),
        });
      };
      reader.onerror = () => reject(new Error('Failed to read text file'));
      reader.readAsText(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        resolve({
          id,
          name: file.name,
          size: file.size,
          type: mimeType,
          category,
          dataUrl,
          base64Data: extractBase64FromDataUrl(dataUrl),
        });
      };
      reader.onerror = () => reject(new Error('Failed to read binary file'));
      reader.readAsDataURL(file);
    }
  });
}
```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/fileAttachmentHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/fileAttachmentHelper.ts tests/fileAttachmentHelper.test.ts
git commit -m "feat(ui): add fileAttachmentHelper utility with size validation, type classification, and reader"
```

---

### Task 2: Extend `playgroundChatHelper.ts` for Multimodal Requests & Storage Protection

**Files:**
- Modify: `ui/src/utils/playgroundChatHelper.ts:10-50,60-140,325-345,430-465`
- Modify: `tests/playgroundChatHelper.test.ts:35-105`

**Interfaces:**
- Re-exports `PlaygroundAttachment` from `./fileAttachmentHelper`
- Updates `PlaygroundChatTurn` with `attachments?: PlaygroundAttachment[]`
- Updates `buildPlaygroundRequest` to format Gemini `inlineData`/`parts` and Claude `image`/`document` blocks
- Updates `deriveSessionTitleFromTurns` to title turns based on attachment names when text is empty
- Updates `savePlaygroundSessionsToStorage` with quota-exceeded fallback

- [x] **Step 1: Write the failing tests in `tests/playgroundChatHelper.test.ts`**

Add tests for multimodal payload construction in `tests/playgroundChatHelper.test.ts`:

```typescript
  it('builds multimodal Gemini /v1beta request with inlineData and text attachments', () => {
    const turnsWithMedia: PlaygroundChatTurn[] = [
      {
        id: '1',
        role: 'user',
        content: 'What is this diagram?',
        attachments: [
          {
            id: 'att-1',
            name: 'chart.png',
            size: 1024,
            type: 'image/png',
            category: 'image',
            base64Data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          },
          {
            id: 'att-2',
            name: 'main.py',
            size: 32,
            type: 'text/x-python',
            category: 'text',
            textContent: 'print("hello world")',
          },
        ],
        timestamp: 1,
      },
    ];

    const settings: PlaygroundRunSettings = {
      protocol: 'gemini',
      model: 'gemini-pro-latest',
      temperature: 0.7,
      maxTokens: 4096,
      stream: false,
      thinkingEnabled: false,
      systemInstruction: '',
      apiKey: '',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(turnsWithMedia, settings);
    expect(req.body.contents[0].parts).toHaveLength(3);
    expect(req.body.contents[0].parts[0]).toEqual({
      inlineData: {
        mimeType: 'image/png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      },
    });
    expect(req.body.contents[0].parts[1].text).toContain('[File: main.py]');
    expect(req.body.contents[0].parts[2]).toEqual({ text: 'What is this diagram?' });
  });

  it('builds multimodal Claude /v1/messages request with image and document blocks', () => {
    const turnsWithMedia: PlaygroundChatTurn[] = [
      {
        id: '1',
        role: 'user',
        content: '',
        attachments: [
          {
            id: 'att-pdf',
            name: 'invoice.pdf',
            size: 2048,
            type: 'application/pdf',
            category: 'document',
            base64Data: 'JVBERi0xLjQK...',
          },
        ],
        timestamp: 1,
      },
    ];

    const settings: PlaygroundRunSettings = {
      protocol: 'claude',
      model: 'gemini-flash-latest',
      temperature: 1.0,
      maxTokens: 2048,
      stream: false,
      thinkingEnabled: false,
      systemInstruction: '',
      apiKey: '',
      adminKey: 'admin-secret',
    };

    const req = buildPlaygroundRequest(turnsWithMedia, settings);
    expect(req.body.messages[0].content).toEqual([
      {
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: 'JVBERi0xLjQK...',
        },
      },
    ]);
  });
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: FAIL (attachments not handled or filtered out)

- [x] **Step 3: Update `ui/src/utils/playgroundChatHelper.ts`**

In `ui/src/utils/playgroundChatHelper.ts`:
1. Re-export `PlaygroundAttachment` from `./fileAttachmentHelper`.
2. Add `attachments?: PlaygroundAttachment[]` to `PlaygroundChatTurn`.
3. In `buildPlaygroundRequest`:
   - Filter `validTurns = turns.filter((t) => !t.isError && (t.content.trim().length > 0 || (t.attachments && t.attachments.length > 0)));`.
   - In Gemini branch, map each turn's `attachments` into `inlineData` (for image and document) and text parts (for code/text), followed by user text.
   - In Claude branch, if attachments exist on user turn, construct an array of content blocks (`{ type: 'image', source: ... }`, `{ type: 'document', source: ... }`, `{ type: 'text', text: ... }`).
4. Update `deriveSessionTitleFromTurns` to derive a title from `t.attachments[0].name` if `firstUser.content` is empty.
5. In `savePlaygroundSessionsToStorage`:
   - If `targetStorage.setItem` throws, catch error and attempt to save sanitized sessions where `turns` in non-active sessions have `base64Data` and `dataUrl` stripped to preserve memory quota.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/playgroundChatHelper.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add ui/src/utils/playgroundChatHelper.ts tests/playgroundChatHelper.test.ts
git commit -m "feat(ui): support multimodal attachments in buildPlaygroundRequest and session storage"
```

---

### Task 3: Implement Multimodal UI & Lightbox in `PlaygroundView.tsx`

**Files:**
- Modify: `ui/src/i18n/locales/zh.ts:365-420`
- Modify: `ui/src/i18n/locales/en.ts:365-420`
- Modify: `ui/src/components/PlaygroundView.tsx`

**Interfaces:**
- Consumes:
  - `PlaygroundAttachment`, `classifyAttachment`, `readFileAsAttachment`, `formatFileSize` from `ui/src/utils/fileAttachmentHelper`
  - `useToast` from `./ToastContext`
- Produces:
  - Composer attachment staging bar with thumbnails & remove buttons
  - Paperclip attachment button & file picker input
  - Clipboard paste & drag-and-drop file ingestion
  - User turn bubble attachment list with image lightbox viewer

- [x] **Step 1: Add localized strings in `ui/src/i18n/locales/zh.ts` and `ui/src/i18n/locales/en.ts`**

Under `playground`:
```typescript
    attachFiles: '添加图片或文档',
    fileSizeExceeded: '文件 "{name}" 超过 5MB 限制',
    dragDropHint: '释放文件即可上传至对话',
    removeAttachment: '移除附件',
    viewOriginalImage: '查看原图',
    attachmentsCount: '{count} 个附件',
```

- [x] **Step 2: Add Staged Attachments State & Upload Handlers in `PlaygroundView.tsx`**

In `ui/src/components/PlaygroundView.tsx`:
1. Add state:
   - `const [stagedAttachments, setStagedAttachments] = useState<PlaygroundAttachment[]>([]);`
   - `const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);`
   - `const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);`
   - `const fileInputRef = useRef<HTMLInputElement | null>(null);`
2. Helper to process file list:
   ```typescript
   const handleFilesUpload = async (files: FileList | File[]) => {
     for (const file of Array.from(files)) {
       try {
         const att = await readFileAsAttachment(file);
         setStagedAttachments((prev) => [...prev, att]);
       } catch (err: any) {
         showToast({
           type: 'warning',
           message: err.message || t('playground.fileSizeExceeded', `File exceeds 5MB limit`),
         });
       }
     }
   };
   ```
3. Wire `onPaste` on the textarea:
   ```typescript
   const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
     if (e.clipboardData && e.clipboardData.files && e.clipboardData.files.length > 0) {
       e.preventDefault();
       void handleFilesUpload(e.clipboardData.files);
     }
   };
   ```
4. Wire drag-and-drop events on the chat/composer wrapper:
   `onDragOver`, `onDragLeave`, `onDrop`.
5. Update `handleSend`:
   - Allow sending when `trimmed || stagedAttachments.length > 0`.
   - Attach `attachments: stagedAttachments.length > 0 ? [...stagedAttachments] : undefined` to the user turn.
   - Clear `setStagedAttachments([])`.

- [x] **Step 3: Render Attachments in Composer and Message Bubbles**

1. Above the textarea:
   - If `stagedAttachments.length > 0`, render a scrollable horizontal flex list of attachment chips:
     - Images: 48x48 rounded thumbnail (`<img src={att.dataUrl} />`) + truncate name + size + remove button (`✕`).
     - Documents & Code: File/Code icon + name + size + remove button (`✕`).
2. Inside message turns list (`turns.map(...)`):
   - In user turns (`isUser`), if `turn.attachments && turn.attachments.length > 0`, render attachment pills:
     - Click on image opens `setPreviewImageUrl(att.dataUrl)`.
     - Documents render download/view pills with file size.
3. Lightbox Modal:
   - If `previewImageUrl`, render a `fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4` modal with `✕` close button and click-outside handler.

- [x] **Step 4: Run full verification suite**

Run: `npm run check && npm run build`
Expected: PASS (all tests pass, typecheck clean, Vite build succeeds)

- [x] **Step 5: Commit**

```bash
git add ui/src/components/PlaygroundView.tsx ui/src/i18n/locales/zh.ts ui/src/i18n/locales/en.ts
git commit -m "feat(ui): support multimodal file upload, paste, drag-and-drop, and preview in PlaygroundView"
```
