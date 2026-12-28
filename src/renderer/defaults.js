export const APP_NAME = 'Wine Notepad';

export const SETTINGS = {
  theme: 'Harbor', fontSize: 14, fontFamily: '', wrap: false, minimap: true, whitespace: false, lineNumbers: true,
  tabSize: 4, insertSpaces: true, sidebar: true, sideWidth: 230,
  lastFolder: '', // where the Open and Save windows start, or Documents
  spelling: null, spellingLanguage: '', words: [], // null and '' follow the language of Windows
};

export const ENCODING_NAMES = {
  utf8: 'UTF-8', utf8bom: 'UTF-8 with BOM', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', windows1252: 'Western (Windows 1252)',
  windows1251: 'Cyrillic (Windows 1251)', windows1250: 'Central European (Windows 1250)', shiftjis: 'Japanese (Shift JIS)',
  gbk: 'Chinese Simplified (GBK)', big5: 'Chinese Traditional (Big5)', euckr: 'Korean (EUC-KR)', cp437: 'DOS (CP 437)',
};
