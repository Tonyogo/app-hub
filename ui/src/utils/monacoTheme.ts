export interface MonacoThemeRule {
  token: string;
  foreground?: string;
  fontStyle?: string;
}

export interface MonacoThemeDefinition {
  base: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light';
  inherit: boolean;
  rules: MonacoThemeRule[];
  colors: Record<string, string>;
}

export interface MonacoEditorLike {
  editor: {
    defineTheme: (themeName: string, themeData: MonacoThemeDefinition) => void;
  };
}

export const defineGeminiProxyTheme = (monaco: MonacoEditorLike): void => {
  monaco.editor.defineTheme('gemini-proxy-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'string.key.json', foreground: '93c5fd', fontStyle: 'bold' }, // Blue 300
      { token: 'string.value.json', foreground: '34d399' }, // Emerald 400
      { token: 'number', foreground: '38bdf8' }, // Sky 400
      { token: 'keyword.json', foreground: 'fbbf24' }, // Amber 400
      { token: 'null', foreground: '858d9e', fontStyle: 'italic' }, // Dark muted
    ],
    colors: {
      'editor.background': '#0b0d11',
      'editorGutter.background': '#0b0d11',
      'editor.lineHighlightBackground': '#161920',
      'editorLineNumber.foreground': '#525a6a',
      'editorLineNumber.activeForeground': '#a1a8b8',
    },
  });

  monaco.editor.defineTheme('gemini-proxy-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'string.key.json', foreground: '1d4ed8', fontStyle: 'bold' }, // Blue 700
      { token: 'string.value.json', foreground: '047857' }, // Emerald 700
      { token: 'number', foreground: '0369a1' }, // Sky 700
      { token: 'keyword.json', foreground: 'b45309' }, // Amber 700
      { token: 'null', foreground: '646b7a', fontStyle: 'italic' }, // Light muted
    ],
    colors: {
      'editor.background': '#ffffff',
      'editorGutter.background': '#ffffff',
      'editor.lineHighlightBackground': '#f5f6f8',
      'editorLineNumber.foreground': '#949ba8',
      'editorLineNumber.activeForeground': '#4b5262',
    },
  });
};
