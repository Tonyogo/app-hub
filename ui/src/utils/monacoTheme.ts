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
      { token: 'null', foreground: '8b8b97', fontStyle: 'italic' }, // Dark muted
    ],
    colors: {
      'editor.background': '#0d0d10',
      'editorGutter.background': '#0d0d10',
      'editor.lineHighlightBackground': '#18181d',
      'editorLineNumber.foreground': '#52525b',
      'editorLineNumber.activeForeground': '#a1a1aa',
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
      { token: 'null', foreground: '6b6b6b', fontStyle: 'italic' }, // Light muted
    ],
    colors: {
      'editor.background': '#f7f7f8',
      'editorGutter.background': '#f7f7f8',
      'editor.lineHighlightBackground': '#efefef',
      'editorLineNumber.foreground': '#a3a3a3',
      'editorLineNumber.activeForeground': '#525252',
    },
  });
};
