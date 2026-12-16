import { appendFileSync } from 'node:fs';
const { Response } = globalThis;

const issues = ['one', 'two', 'three'].map((key, index) => ({
  key, component: `demo:${key}.ts`, line: 1, rule: 'typescript:S1128', message: 'Remove unused import',
  type: index === 2 ? 'BUG' : 'CODE_SMELL', severity: 'MINOR',
}));
globalThis.fetch = async url => {
  appendFileSync('calls.log', `${url.pathname}\n`);
  switch (url.pathname) {
    case '/api/issues/search': return Response.json({ issues, paging: { pageIndex: 1, pageSize: 500, total: 3 } });
    case '/api/measures/component': return Response.json({ component: { measures: [] } });
    case '/api/qualitygates/project_status': return Response.json({ projectStatus: { status: 'OK' } });
    default: throw new Error('Unexpected network request');
  }
};
