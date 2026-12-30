// Some languages load other files while they are only being checked. Reaching for one on another
// computer would hand it this user's Windows sign-in, and one without an end fills the memory.
// So code that may do so is only checked once the user trusts it.

// C has many ways to name a file, so this looks for code that is known to name none: each line
// that starts with # is one of these, and the words below, which can make up others, are not used.
const HARMLESS = new RegExp([
  String.raw`include[^\S\n]*<(?!/)(?![^>\n]*(?:\.\.|//))[\w.+/-]+>`, // <stdio.h>, which comes with the compiler
  String.raw`(?:define|undef|if|ifn?def|elif|elifn?def|else|endif|error|warning)\b`,
  String.raw`pragma[^\S\n]+(?:once|pack|omp|warning|comment|region|endregion|STDC|(?:GCC|clang)[^\S\n]+diagnostic)\b`,
  String.raw`(?![^\n]*\S)`, // nothing at all
].map((part) => `(?:${part})`).join('|'), 'y');
const DIRECTIVE = /(?:^|\*\/)[^\S\n]*#[^\S\n]*/gm;
const MAKES_OTHERS = /##|%:|\?\?[=/]|__has_(?:include|embed)|_Pragma|__pragma|\bimport\b|\b_*asm(?:__)?\b(?![^\S\n]*\()/;

function loadsC(text) {
  // A backslash at the end of a line joins it to the next, even in the middle of a word.
  const code = text.replaceAll('\0', ' ').replace(/\\[^\S\n]*\n/g, '');
  if (MAKES_OTHERS.test(code)) return true;
  for (const { index, 0: start } of code.matchAll(DIRECTIVE)) {
    HARMLESS.lastIndex = index + start.length;
    if (!HARMLESS.test(code)) return true;
  }
  return false;
}

const POWERSHELL = [/using(?:\s|<#(?:(?!#>)[\s\S])*#>|#.*\n)+(?:module|assembly)/iu, /import.dscresource/iu];
const RULES = {
  c: loadsC,
  cpp: loadsC,
  powershell: (text) => POWERSHELL.some((rule) => rule.test(text.replaceAll('`', ''))),
};

export const loadsFiles = (language, text) => !!RULES[language]?.(text.replace(/\r\n?/g, '\n'));
