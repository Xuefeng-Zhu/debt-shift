export interface Issue {
  key: string;
  rule: string;
  type: string;
  severity: string;
  message: string;
  file: string;
  line?: number;
  endLine?: number;
}

const mechanical = new Set([
  'S1128', 'S1481', 'S3353', 'S4325', 'S3358', 'S1874', 'S6759', 'S3863',
]);

export interface Risk {
  grade: 'low' | 'medium' | 'high';
  reason: string;
}

export function assessRisk(issue: Issue, maxLines = 50): Risk {
  const { type, severity, rule, file, line, endLine } = issue;
  if (type !== 'CODE_SMELL') return { grade: 'high', reason: `Needs human review: ${type}` };
  if (!['INFO', 'MINOR', 'MAJOR'].includes(severity)) {
    return { grade: 'high', reason: `Unsafe severity: ${severity}` };
  }
  if (!file || !line || line < 1 || (endLine ?? line) < line) {
    return { grade: 'high', reason: 'Missing or invalid source location' };
  }
  const lines = (endLine ?? line) - line + 1;
  if (lines > maxLines) return { grade: 'high', reason: `${lines} lines exceed budget` };
  const id = rule.replace(/^(typescript|javascript):/, '');
  if (rule === 'typescript:S6850' && file.endsWith('.tsx') && lines <= 10) {
    return { grade: 'medium', reason: 'Heading wrapper: require explicit rendering of existing children' };
  }
  if (!mechanical.has(id)) return { grade: 'high', reason: `Rule not allowlisted: ${rule}` };

  const test = /(?:^|\/)(?:__tests__|tests?|spec)\//.test(file)
    || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
  const low = test || (severity !== 'MAJOR' && lines === 1 && id !== 'S1874');
  return {
    grade: low ? 'low' : 'medium',
    reason: `${rule}, ${severity}, ${test ? 'test' : 'production'}, ${lines} line(s)`,
  };
}
