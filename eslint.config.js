import js from '@eslint/js';
import ts from 'typescript-eslint';

export default [
  { ignores: ['dist/**', 'coverage/**', 'state/**', '.refs/**', '.omega/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
];
